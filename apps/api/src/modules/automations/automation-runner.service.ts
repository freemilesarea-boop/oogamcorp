import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type AutomationRule, type AutomationRun } from '@prisma/client';
import {
  actionDef, evaluateConditions, kstYmd, nextScheduleAt, requiredPermissionsFor, triggerAvailable, triggerDef,
  type AutomationAction, type AutomationActionResult, type AutomationCondition, type AutomationTriggerDef, type PermissionKey, type ScheduleConfig,
} from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { ProjectAccessService } from '../projects/project-access.service';
import { AutomationActionsService } from './automation-actions.service';
import { automationContext, MAX_AUTOMATION_DEPTH, type AutomationEvent, type AutomationEventHandler } from './automation-events.service';
import { RetryableError } from './webhook-sender';

/** 재시도 가능한 실패 최대 횟수 */
export const MAX_ATTEMPTS = 3;
/** n번째 실패 후 다음 시도까지 (분) */
const BACKOFF_MINUTES = [5, 30];
/** 사건 직후(응답 후) 바로 실행할 때의 시간 예산 — 넘으면 남은 작업은 크론이 이어서 */
export const INLINE_BUDGET_MS = 6_000;
/** 크론 1회 시간 예산 */
const CRON_BUDGET_MS = 45_000;
const STALE_RUNNING_MS = 10 * 60_000;
export const RUN_RETENTION_DAYS = 90;
const MAX_INPUT_STRING = 500;

/** 규칙당 1시간 실행 한도 (넘으면 규칙을 자동으로 멈추고 소유자에게 알린다) */
export function hourlyRunLimit(): number {
  const n = Number(process.env.AUTOMATION_RULE_HOURLY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 100;
}

const disabledPrefixes = () => loadConfig().disabledPermissionPrefixes;

/** payload 를 트리거 필드만 남기고 길이를 제한한다 (실행 기록·웹훅에 쓰는 값) */
export function sanitizePayload(def: AutomationTriggerDef, payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    const v = payload[f.key];
    if (v === undefined) continue;
    if (v === null || typeof v === 'number' || typeof v === 'boolean') out[f.key] = v;
    else if (Array.isArray(v)) out[f.key] = v.slice(0, 50).map((x) => String(x).slice(0, MAX_INPUT_STRING));
    else if (v instanceof Date) out[f.key] = v.toISOString();
    else out[f.key] = String(v).slice(0, MAX_INPUT_STRING);
  }
  return out;
}

type RuleRow = AutomationRule;
const asResults = (v: Prisma.JsonValue): AutomationActionResult[] => (Array.isArray(v) ? (v as unknown as AutomationActionResult[]) : []);

/**
 * 규칙 일치 → 조건 평가 → 실행 기록 → 작업 실행 (시간 예산 안에서) → 실패 시 재시도 예약.
 * 상주 프로세스·메모리 큐 없이 동작한다: 지연·재시도는 automation_runs 테이블 + 15분 크론.
 */
@Injectable()
export class AutomationRunner implements AutomationEventHandler {
  private readonly logger = new Logger('Automations');

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly projectAccess: ProjectAccessService,
    private readonly actions: AutomationActionsService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── 소유자 권한 ─────────────

  /** 규칙 소유자의 인증 문맥 (세션 없이). 비활성·퇴사·조직 이탈이면 null */
  async ownerAuth(organizationId: string, userId: string): Promise<AuthContext | null> {
    const m = await this.prisma.membership.findFirst({
      where: { organizationId, userId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
      include: { role: true, user: { select: { email: true, name: true } } },
    });
    if (!m) return null;
    const permissions = await this.access.resolvePermissions({ organizationId, userId, roleId: m.roleId, departmentId: m.departmentId });
    const disabled = disabledPrefixes();
    for (const p of [...permissions]) if (disabled.some((d) => p.startsWith(d))) permissions.delete(p);
    return {
      sessionId: 'automation', userId, organizationId, membershipId: m.id, email: m.user.email, name: m.user.name,
      roleKey: m.role.key, roleRank: m.role.rank, departmentId: m.departmentId, permissions, csrfToken: '',
      mfa: { enabled: false, verified: true, required: false },
    };
  }

  /** 소유자에게 없는 권한 목록 */
  missingPermissions(owner: AuthContext, triggerType: string, actions: { type: string }[]): PermissionKey[] {
    return requiredPermissionsFor(triggerType, actions).filter((p) => !owner.permissions.has(p));
  }

  /** 소유자가 이 사건의 대상(업무·프로젝트·설문)을 볼 수 있는지 — 볼 수 없는 내용을 알림·웹훅으로 옮기지 않기 위해 */
  async canSeeEvent(owner: AuthContext, def: AutomationTriggerDef, payload: Record<string, unknown>): Promise<boolean> {
    const projectId = typeof payload.projectId === 'string' ? payload.projectId : null;
    if (def.key.startsWith('task.') || def.key === 'project.created') {
      if (projectId) {
        try {
          await this.projectAccess.require(owner, projectId, 'view');
          return true;
        } catch {
          return false;
        }
      }
      // 개인 업무: 작성자·담당자만
      const assignees = Array.isArray(payload.assigneeIds) ? payload.assigneeIds.map(String) : [];
      return payload.creatorId === owner.userId || assignees.includes(owner.userId);
    }
    if (def.key === 'survey.closed') return payload.authorId === owner.userId || owner.roleKey === 'OWNER' || owner.roleKey === 'EXECUTIVE';
    return true;
  }

  // ───────────── 사건 처리 ─────────────

  async handleEvent(ev: AutomationEvent): Promise<void> {
    if (ev.depth >= MAX_AUTOMATION_DEPTH) return;
    const def = triggerDef(ev.eventType);
    if (!def || def.config === 'schedule' || !triggerAvailable(def, disabledPrefixes())) return;
    const rules = await this.prisma.automationRule.findMany({
      where: { organizationId: ev.organizationId, triggerType: ev.eventType, enabled: true, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    if (!rules.length) return;
    const payload = await this.enrich(def, sanitizePayload(def, ev.payload));
    const deadline = Date.now() + INLINE_BUDGET_MS;
    for (const rule of rules) {
      try {
        await this.fireRule(rule, def, payload, { depth: ev.depth, actorUserId: ev.actorUserId, eventKey: null, deadline });
      } catch (e) {
        this.logger.error(`자동화 규칙 실행 실패 ${rule.id}: ${(e as Error).message}`);
      }
    }
  }

  /** xxxId 사용자 필드에 대응하는 xxxName 필드가 비어 있으면 이름을 채운다 */
  private async enrich(def: AutomationTriggerDef, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const wanted = def.fields.filter((f) => f.type === 'user' && f.key.endsWith('Id')).map((f) => ({ id: f.key, name: f.key.replace(/Id$/, 'Name') }))
      .filter((p) => def.fields.some((f) => f.key === p.name) && payload[p.name] === undefined && typeof payload[p.id] === 'string');
    if (!wanted.length) return payload;
    const users = await this.prisma.user.findMany({ where: { id: { in: wanted.map((w) => payload[w.id] as string) } }, select: { id: true, name: true } });
    const byId = new Map(users.map((u) => [u.id, u.name]));
    const out = { ...payload };
    for (const w of wanted) out[w.name] = byId.get(payload[w.id] as string) ?? null;
    return out;
  }

  /**
   * 규칙 하나에 사건 적용. 조건이 맞으면 실행 기록을 남기고 바로 실행한다.
   * 같은 eventKey(예약 회차·마감 임박 업무)는 한 번만 기록된다.
   */
  async fireRule(
    rule: RuleRow, def: AutomationTriggerDef, payload: Record<string, unknown>,
    opts: { depth: number; actorUserId: string | null; eventKey: string | null; deadline: number },
  ): Promise<AutomationRun | null> {
    const conds = (Array.isArray(rule.conditions) ? rule.conditions : []) as unknown as AutomationCondition[];
    if (!evaluateConditions(conds, payload, def.fields).matched) return null;
    if (await this.rateLimited(rule)) return null;
    let run: AutomationRun;
    try {
      run = await this.prisma.automationRun.create({
        data: {
          organizationId: rule.organizationId, ruleId: rule.id, eventType: def.key, eventKey: opts.eventKey,
          input: payload as Prisma.InputJsonValue, depth: opts.depth, actorUserId: opts.actorUserId,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
    await this.prisma.automationRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date(), runCount: { increment: 1 } } });
    await this.execute(run.id, opts.deadline);
    return run;
  }

  /** 1시간 실행 한도를 넘으면 규칙을 멈추고 소유자에게 알린다 */
  private async rateLimited(rule: RuleRow): Promise<boolean> {
    const limit = hourlyRunLimit();
    const recent = await this.prisma.automationRun.count({ where: { ruleId: rule.id, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
    if (recent < limit) return false;
    const paused = await this.prisma.automationRule.updateMany({
      where: { id: rule.id, enabled: true },
      data: { enabled: false, pausedReason: 'RATE_LIMIT', pausedAt: new Date() },
    });
    if (paused.count) {
      await this.audit.log({ action: 'automation.rule.auto_paused', organizationId: rule.organizationId, entityType: 'automation_rule', entityId: rule.id, metadata: { reason: 'RATE_LIMIT', limit } });
      await this.notify.send({
        organizationId: rule.organizationId, userIds: [rule.ownerId], type: 'SYSTEM',
        title: `[자동화 일시 중지] ${rule.name}`,
        body: `1시간에 ${limit}번을 넘게 실행되어 규칙을 멈췄습니다. 조건을 확인한 뒤 다시 켜 주세요.`,
        link: `/admin/automations/${rule.id}`,
      }).catch((e: unknown) => this.logger.error(`일시 중지 알림 실패: ${(e as Error).message}`));
    }
    return true;
  }

  /**
   * 실행 1회. PENDING → RUNNING 으로 선점한 쪽만 실행한다(동시 실행 방지).
   * 이미 성공한 작업은 건너뛰고(재시도 시 중복 방지), 시간 예산을 넘으면 남은 작업을 PENDING 으로 남긴다.
   */
  async execute(runId: string, deadline: number, now = new Date()): Promise<void> {
    const claimed = await this.prisma.automationRun.updateMany({
      where: { id: runId, status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      data: { status: 'RUNNING', startedAt: now },
    });
    if (!claimed.count) return;
    const run = await this.prisma.automationRun.findUniqueOrThrow({ where: { id: runId }, include: { rule: true } });
    const rule = run.rule;
    const fail = (error: string) =>
      this.prisma.automationRun.update({ where: { id: runId }, data: { status: 'FAILED', error: error.slice(0, 1000), finishedAt: new Date(), nextAttemptAt: null } });

    const def = triggerDef(rule.triggerType);
    if (rule.deletedAt || !def) return void (await fail('규칙이 삭제되었습니다.'));
    if (!triggerAvailable(def, disabledPrefixes())) return void (await fail('이 배포에서 꺼 둔 기능의 규칙입니다.'));
    const owner = await this.ownerAuth(rule.organizationId, rule.ownerId);
    if (!owner) return void (await fail('규칙 소유자가 비활성 상태라 실행하지 않았습니다.'));
    const actions = (Array.isArray(rule.actions) ? rule.actions : []) as unknown as AutomationAction[];
    if (!owner.permissions.has('automations.manage')) return void (await fail('규칙 소유자에게 자동화 관리 권한이 없습니다.'));
    if (!owner.permissions.has(def.requiredPermission)) return void (await fail(`규칙 소유자에게 '${def.requiredPermission}' 권한이 없어 이 사건을 처리할 수 없습니다.`));
    const payload = (run.input ?? {}) as Record<string, unknown>;
    if (!(await this.canSeeEvent(owner, def, payload))) return void (await fail('규칙 소유자가 볼 수 없는 대상의 사건이라 실행하지 않았습니다.'));

    const prev = new Map(asResults(run.actionResults).map((r) => [r.index, r]));
    const results: AutomationActionResult[] = [];
    let deferred = false;
    for (const [index, action] of actions.entries()) {
      const done = prev.get(index);
      if (done && (done.status === 'SUCCESS' || done.status === 'SKIPPED' || done.status === 'FAILED')) {
        results.push(done);
        continue;
      }
      if (Date.now() > deadline) {
        deferred = true;
        break;
      }
      const missing = (actionDef(action.type)?.permissions ?? []).filter((p) => !owner.permissions.has(p));
      if (missing.length) {
        results.push({ index, type: action.type, status: 'FAILED', message: `규칙 소유자에게 권한이 없습니다: ${missing.join(', ')}` });
        continue;
      }
      try {
        const out = await automationContext.run({ depth: run.depth + 1, ruleId: rule.id }, () =>
          this.actions.execute(action, { owner, def, payload, actorUserId: run.actorUserId, rule, runId, now: new Date() }),
        );
        results.push({ index, type: action.type, status: 'SUCCESS', message: out.message, ref: out.ref });
      } catch (e) {
        const message = (e as Error).message?.slice(0, 300) || '알 수 없는 오류';
        results.push({ index, type: action.type, status: e instanceof RetryableError ? 'RETRY' : 'FAILED', message });
      }
    }

    const retry = results.some((r) => r.status === 'RETRY');
    const firstError = results.find((r) => r.status === 'FAILED' || r.status === 'RETRY')?.message ?? null;
    if (deferred && !retry) {
      await this.prisma.automationRun.update({
        where: { id: runId }, data: { status: 'PENDING', actionResults: results as unknown as Prisma.InputJsonValue, nextAttemptAt: null },
      });
      return;
    }
    if (retry) {
      const attempts = run.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        const final = results.map((r) => (r.status === 'RETRY' ? { ...r, status: 'FAILED' as const } : r));
        await this.prisma.automationRun.update({
          where: { id: runId },
          data: { status: 'FAILED', attempts, actionResults: final as unknown as Prisma.InputJsonValue, error: `${MAX_ATTEMPTS}번 시도했지만 실패했습니다: ${firstError}`.slice(0, 1000), finishedAt: new Date(), nextAttemptAt: null },
        });
        return;
      }
      await this.prisma.automationRun.update({
        where: { id: runId },
        data: {
          status: 'PENDING', attempts, actionResults: results as unknown as Prisma.InputJsonValue, error: firstError,
          nextAttemptAt: new Date(Date.now() + BACKOFF_MINUTES[Math.min(attempts - 1, BACKOFF_MINUTES.length - 1)] * 60_000),
        },
      });
      return;
    }
    const failed = results.some((r) => r.status === 'FAILED');
    await this.prisma.automationRun.update({
      where: { id: runId },
      data: { status: failed ? 'FAILED' : 'SUCCESS', actionResults: results as unknown as Prisma.InputJsonValue, error: failed ? firstError : null, finishedAt: new Date(), nextAttemptAt: null },
    });
  }

  // ───────────── 크론 ─────────────

  /** 15분마다: 멈춘 실행 복구 → 예약 트리거 → 마감 임박 → 재시도 → 오래된 기록 정리. 여러 번 실행해도 결과가 같다 */
  async runCron(now = new Date()) {
    const deadline = Date.now() + CRON_BUDGET_MS;
    const result = { recovered: 0, scheduled: 0, dueSoon: 0, retried: 0, purged: 0 };
    result.recovered = (await this.prisma.automationRun.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - STALE_RUNNING_MS) } },
      data: { status: 'PENDING', nextAttemptAt: null },
    })).count;

    if (triggerDef('schedule')) result.scheduled = await this.fireSchedules(now, deadline);
    result.dueSoon = await this.fireDueSoon(now, deadline);

    const pending = await this.prisma.automationRun.findMany({
      where: { status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      take: 100,
    });
    for (const r of pending) {
      if (Date.now() > deadline) break;
      try {
        await this.execute(r.id, deadline, now);
        result.retried += 1;
      } catch (e) {
        this.logger.error(`자동화 재시도 실패 ${r.id}: ${(e as Error).message}`);
      }
    }
    result.purged = (await this.prisma.automationRun.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RUN_RETENTION_DAYS * 86_400_000) } } })).count;
    return result;
  }

  private async fireSchedules(now: Date, deadline: number): Promise<number> {
    const def = triggerDef('schedule')!;
    const rules = await this.prisma.automationRule.findMany({
      where: { triggerType: 'schedule', enabled: true, deletedAt: null, OR: [{ nextScheduledAt: null }, { nextScheduledAt: { lte: now } }] },
      take: 200,
    });
    let fired = 0;
    for (const rule of rules) {
      if (Date.now() > deadline) break;
      const cfg = (rule.triggerConfig ?? {}) as unknown as ScheduleConfig;
      const next = nextScheduleAt(cfg, now);
      // 다음 회차를 먼저 잡아(선점) 동시 실행에도 한 번만
      const claimed = await this.prisma.automationRule.updateMany({ where: { id: rule.id, nextScheduledAt: rule.nextScheduledAt }, data: { nextScheduledAt: next } });
      if (!claimed.count || !rule.nextScheduledAt) continue;
      const slot = rule.nextScheduledAt;
      const k = new Date(slot.getTime() + 9 * 3600_000);
      const payload = { date: kstYmd(slot), weekday: String(k.getUTCDay()), time: k.toISOString().slice(11, 16) };
      try {
        const run = await this.fireRule(rule, def, payload, { depth: 0, actorUserId: null, eventKey: `schedule:${slot.toISOString()}`, deadline });
        if (run) fired += 1;
      } catch (e) {
        this.logger.error(`예약 자동화 실패 ${rule.id}: ${(e as Error).message}`);
      }
    }
    return fired;
  }

  private async fireDueSoon(now: Date, deadline: number): Promise<number> {
    const def = triggerDef('task.due_soon')!;
    const rules = await this.prisma.automationRule.findMany({ where: { triggerType: 'task.due_soon', enabled: true, deletedAt: null }, take: 200 });
    let fired = 0;
    const today = kstYmd(now);
    for (const rule of rules) {
      if (Date.now() > deadline) break;
      const daysBefore = Number((rule.triggerConfig as { daysBefore?: number } | null)?.daysBefore ?? 1);
      const target = new Date(Date.parse(`${today}T00:00:00Z`) + daysBefore * 86_400_000);
      const tasks = await this.prisma.task.findMany({
        where: { organizationId: rule.organizationId, deletedAt: null, status: { not: 'DONE' }, dueDate: target },
        include: { assignees: { select: { user: { select: { id: true, name: true } } } }, project: { select: { name: true, deletedAt: true } } },
        take: 200,
      });
      if (!tasks.length) continue;
      const keys = tasks.map((t) => `due:${t.id}:${kstYmd(target)}`);
      const done = new Set((await this.prisma.automationRun.findMany({ where: { ruleId: rule.id, eventKey: { in: keys } }, select: { eventKey: true } })).map((r) => r.eventKey));
      for (const t of tasks) {
        if (Date.now() > deadline) break;
        const key = `due:${t.id}:${kstYmd(target)}`;
        if (done.has(key) || t.project?.deletedAt) continue;
        const payload = await this.enrich(def, sanitizePayload(def, {
          taskId: t.id, title: t.title, projectId: t.projectId, projectName: t.project?.name ?? null, status: t.status, priority: t.priority,
          dueDate: kstYmd(target), assigneeIds: t.assignees.map((a) => a.user.id), assigneeNames: t.assignees.map((a) => a.user.name).join(', '),
          creatorId: t.createdById, daysLeft: daysBefore,
        }));
        try {
          const run = await this.fireRule(rule, def, payload, { depth: 0, actorUserId: null, eventKey: key, deadline });
          if (run) fired += 1;
        } catch (e) {
          this.logger.error(`마감 임박 자동화 실패 ${rule.id}: ${(e as Error).message}`);
        }
      }
    }
    return fired;
  }
}
