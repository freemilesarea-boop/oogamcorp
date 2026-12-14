import { randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type AutomationRule } from '@prisma/client';
import {
  AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS, evaluateConditions, nextScheduleAt, triggerAvailable, triggerDef, validateRule,
  type AutomationAction, type AutomationCondition, type AutomationTriggerDef, type ScheduleConfig,
} from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { seal } from '../../common/crypto/secret-box';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { ProjectAccessService } from '../projects/project-access.service';
import { AutomationActionsService, WEBHOOK_SECRET_AAD } from './automation-actions.service';
import { AutomationRunner, hourlyRunLimit, sanitizePayload } from './automation-runner.service';
import type { CreateRuleDto, DryRunDto, RunQueryDto, UpdateRuleDto } from './automations.dto';

const pick = <T extends Record<string, unknown>>(o: T, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

const ACTION_KEYS: Record<AutomationAction['type'], string[]> = {
  notify: ['recipients', 'title', 'body', 'link'],
  create_task: ['projectId', 'title', 'description', 'assignee', 'dueOffsetDays', 'priority'],
  create_project: ['name', 'description', 'managerField'],
  post_message: ['roomId', 'body'],
  create_event: ['title', 'description', 'dayOffset', 'time', 'durationMinutes', 'attendeeFields', 'attendeeUserIds'],
  add_comment: ['body'],
  webhook: ['url', 'sign'],
};

/** 저장할 값만 남긴다 (알 수 없는 키는 버림) */
export function normalizeActions(raw: Record<string, unknown>[]): AutomationAction[] {
  return raw.map((a) => {
    const type = String(a.type) as AutomationAction['type'];
    const out: Record<string, unknown> = { type, ...pick(a, ACTION_KEYS[type] ?? []) };
    if (type === 'notify' && out.recipients && typeof out.recipients === 'object') out.recipients = pick(out.recipients as Record<string, unknown>, ['users', 'roles', 'departments', 'actor', 'fields']);
    if (type === 'create_task' && out.assignee && typeof out.assignee === 'object') out.assignee = pick(out.assignee as Record<string, unknown>, ['mode', 'userId', 'field']);
    return out as unknown as AutomationAction;
  });
}
export function normalizeConditions(raw: Record<string, unknown>[] | undefined): AutomationCondition[] {
  return (raw ?? []).map((c) => pick(c, ['field', 'op', 'value']) as unknown as AutomationCondition);
}
export function normalizeTriggerConfig(def: AutomationTriggerDef, raw: Record<string, unknown> | undefined): Record<string, unknown> {
  if (def.config === 'schedule') return pick(raw ?? {}, ['frequency', 'weekdays', 'time']);
  if (def.config === 'due_soon') return pick(raw ?? {}, ['daysBefore']);
  return {};
}

type RuleDraft = { name: string; triggerType: string; triggerConfig: Record<string, unknown>; conditions: AutomationCondition[]; actions: AutomationAction[] };

@Injectable()
export class AutomationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly runner: AutomationRunner,
    private readonly actions: AutomationActionsService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  private disabled() {
    return loadConfig().disabledPermissionPrefixes;
  }

  meta(auth: AuthContext) {
    const disabled = this.disabled();
    return {
      availableTriggers: AUTOMATION_TRIGGERS.filter((t) => triggerAvailable(t, disabled)).map((t) => t.key),
      /** 지금 사용자가 저장할 수 있는 작업 (작업별 권한) */
      allowedActions: AUTOMATION_ACTIONS.filter((a) => a.permissions.every((p) => auth.permissions.has(p))).map((a) => a.type),
      /** 트리거 열람 권한이 있는 트리거 */
      allowedTriggers: AUTOMATION_TRIGGERS.filter((t) => triggerAvailable(t, disabled) && auth.permissions.has(t.requiredPermission)).map((t) => t.key),
      hourlyLimit: hourlyRunLimit(),
    };
  }

  // ───────────── 검증 ─────────────

  /** 형식 검증 + 참조 확인 + 저장하는 사람(=소유자)의 권한 확인 */
  private async validate(auth: AuthContext, d: RuleDraft): Promise<AutomationTriggerDef> {
    const errors = validateRule(d);
    if (errors.length) throw new BadRequestException(errors.join(' / '));
    const def = triggerDef(d.triggerType)!;
    if (!triggerAvailable(def, this.disabled())) throw new BadRequestException('이 배포에서 사용할 수 없는 트리거입니다.');
    const missing = this.runner.missingPermissions(auth, d.triggerType, d.actions);
    if (missing.length) throw new ForbiddenException(`이 규칙을 저장하려면 다음 권한이 필요합니다: ${missing.join(', ')}`);

    const org = auth.organizationId;
    const userIds = new Set<string>();
    const deptIds = new Set<string>();
    for (const [i, a] of d.actions.entries()) {
      const n = `작업 ${i + 1}`;
      if (a.type === 'notify') {
        a.recipients.users?.forEach((u) => userIds.add(u));
        a.recipients.departments?.forEach((x) => deptIds.add(x));
      }
      if (a.type === 'create_task') {
        if (a.assignee?.mode === 'user' && a.assignee.userId) userIds.add(a.assignee.userId);
        if (a.projectId) {
          try {
            await this.projectAccess.require(auth, a.projectId, 'edit');
          } catch {
            throw new BadRequestException(`${n}: 업무를 만들 수 있는 프로젝트가 아닙니다.`);
          }
        }
      }
      if (a.type === 'create_event') a.attendeeUserIds?.forEach((u) => userIds.add(u));
      if (a.type === 'post_message') {
        const room = await this.prisma.chatRoom.findFirst({ where: { id: a.roomId, organizationId: org, archivedAt: null }, select: { type: true, members: { where: { userId: auth.userId, leftAt: null }, select: { id: true } } } });
        if (!room || room.type !== 'CHANNEL') throw new BadRequestException(`${n}: 메신저 채널을 찾을 수 없습니다.`);
        if (!room.members.length) throw new BadRequestException(`${n}: 참여 중인 채널에만 글을 남길 수 있습니다.`);
      }
    }
    if (userIds.size) {
      const n = await this.prisma.membership.count({ where: { organizationId: org, userId: { in: [...userIds] } } });
      if (n !== userIds.size) throw new BadRequestException('조직에 속하지 않은 사용자가 포함되어 있습니다.');
    }
    if (deptIds.size) {
      const n = await this.prisma.department.count({ where: { organizationId: org, id: { in: [...deptIds] }, deletedAt: null } });
      if (n !== deptIds.size) throw new BadRequestException('알 수 없는 부서가 포함되어 있습니다.');
    }
    return def;
  }

  private nextSchedule(def: AutomationTriggerDef, cfg: Record<string, unknown>): Date | null {
    return def.config === 'schedule' ? nextScheduleAt(cfg as unknown as ScheduleConfig, new Date()) : null;
  }

  /** 서명이 필요한 웹훅이 있는데 비밀값이 없으면 새로 만든다 (원문은 이번 응답에서만 보여 줌) */
  private secretFor(actions: AutomationAction[], existing: string | null): { sealed: string | null; plain?: string } {
    const needs = actions.some((a) => a.type === 'webhook' && a.sign);
    if (!needs || existing) return { sealed: existing };
    const plain = `whsec_${randomBytes(24).toString('base64url')}`;
    return { sealed: seal(plain, WEBHOOK_SECRET_AAD), plain };
  }

  // ───────────── 조회 ─────────────

  private async require(auth: AuthContext, id: string): Promise<AutomationRule> {
    const r = await this.prisma.automationRule.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!r) throw new NotFoundException('자동화 규칙을 찾을 수 없습니다.');
    return r;
  }

  private async present(auth: AuthContext, rules: AutomationRule[]) {
    const ownerIds = [...new Set(rules.map((r) => r.ownerId))];
    const [users, lastRuns] = await Promise.all([
      ownerIds.length ? this.prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : [],
      rules.length
        ? this.prisma.automationRun.findMany({ where: { ruleId: { in: rules.map((r) => r.id) } }, distinct: ['ruleId'], orderBy: [{ ruleId: 'asc' }, { createdAt: 'desc' }], select: { ruleId: true, status: true, createdAt: true } })
        : [],
    ]);
    const byUser = new Map(users.map((u) => [u.id, u]));
    const byRule = new Map(lastRuns.map((r) => [r.ruleId, r]));
    const disabled = this.disabled();
    return rules.map((r) => {
      const def = triggerDef(r.triggerType);
      return {
        id: r.id, name: r.name, description: r.description, enabled: r.enabled, pausedReason: r.pausedReason, pausedAt: r.pausedAt,
        owner: byUser.get(r.ownerId) ?? { id: r.ownerId, name: '알 수 없음' },
        triggerType: r.triggerType, triggerConfig: r.triggerConfig, conditions: r.conditions, actions: r.actions,
        hasWebhookSecret: !!r.webhookSecretSealed,
        available: !!def && triggerAvailable(def, disabled),
        nextScheduledAt: r.nextScheduledAt, lastRunAt: r.lastRunAt, runCount: r.runCount,
        lastRunStatus: byRule.get(r.id)?.status ?? null,
        createdAt: r.createdAt, updatedAt: r.updatedAt,
        canManage: auth.permissions.has('automations.manage'),
      };
    });
  }

  async list(auth: AuthContext) {
    const rows = await this.prisma.automationRule.findMany({ where: { organizationId: auth.organizationId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 300 });
    return this.present(auth, rows);
  }

  async get(auth: AuthContext, id: string) {
    const [rule] = await this.present(auth, [await this.require(auth, id)]);
    const ownerAuth = await this.runner.ownerAuth(auth.organizationId, rule.owner.id);
    const ownerIssue = !ownerAuth
      ? '규칙 소유자가 비활성 상태입니다. 다른 관리자가 저장하면 그 사람이 소유자가 됩니다.'
      : (() => {
          const missing = this.runner.missingPermissions(ownerAuth, rule.triggerType, (rule.actions as unknown as AutomationAction[]) ?? []);
          return missing.length ? `규칙 소유자에게 권한이 없어 실행되지 않습니다: ${missing.join(', ')}` : null;
        })();
    return { ...rule, ownerIssue };
  }

  // ───────────── 생성·수정 ─────────────

  async create(auth: AuthContext, dto: CreateRuleDto) {
    const def0 = triggerDef(dto.triggerType);
    if (!def0) throw new BadRequestException('트리거를 선택하세요.');
    const draft: RuleDraft = {
      name: dto.name.trim(), triggerType: dto.triggerType, triggerConfig: normalizeTriggerConfig(def0, dto.triggerConfig),
      conditions: normalizeConditions(dto.conditions), actions: normalizeActions(dto.actions),
    };
    const def = await this.validate(auth, draft);
    const secret = this.secretFor(draft.actions, null);
    const enabled = dto.enabled ?? true;
    const rule = await this.prisma.$transaction(async (tx) => {
      const r = await tx.automationRule.create({
        data: {
          organizationId: auth.organizationId, name: draft.name, description: dto.description?.trim() || null, enabled,
          ownerId: auth.userId, createdById: auth.userId, triggerType: draft.triggerType,
          triggerConfig: draft.triggerConfig as Prisma.InputJsonValue, conditions: draft.conditions as unknown as Prisma.InputJsonValue,
          actions: draft.actions as unknown as Prisma.InputJsonValue, webhookSecretSealed: secret.sealed,
          nextScheduledAt: enabled ? this.nextSchedule(def, draft.triggerConfig) : null,
        },
      });
      await this.audit.forUser(auth, 'automation.rule.created', { entityType: 'automation_rule', entityId: r.id, metadata: { name: r.name, triggerType: r.triggerType, actions: draft.actions.map((a) => a.type) } }, tx);
      return r;
    });
    return { ...(await this.get(auth, rule.id)), ...(secret.plain ? { webhookSecret: secret.plain } : {}) };
  }

  /** 수정한 사람이 새 소유자가 된다 (작업은 소유자 권한으로 실행되므로 권한 상승 방지) */
  async update(auth: AuthContext, id: string, dto: UpdateRuleDto) {
    const before = await this.require(auth, id);
    const triggerType = dto.triggerType ?? before.triggerType;
    const def0 = triggerDef(triggerType);
    if (!def0) throw new BadRequestException('트리거를 선택하세요.');
    const draft: RuleDraft = {
      name: (dto.name ?? before.name).trim(), triggerType,
      triggerConfig: dto.triggerConfig !== undefined ? normalizeTriggerConfig(def0, dto.triggerConfig) : normalizeTriggerConfig(def0, before.triggerConfig as Record<string, unknown>),
      conditions: dto.conditions !== undefined ? normalizeConditions(dto.conditions) : (before.conditions as unknown as AutomationCondition[]),
      actions: dto.actions !== undefined ? normalizeActions(dto.actions) : (before.actions as unknown as AutomationAction[]),
    };
    if (dto.triggerType && dto.triggerType !== before.triggerType && dto.conditions === undefined) draft.conditions = [];
    const def = await this.validate(auth, draft);
    const secret = this.secretFor(draft.actions, before.webhookSecretSealed);
    const changed = Object.entries(dto).filter(([, v]) => v !== undefined).map(([k]) => k);
    await this.prisma.$transaction(async (tx) => {
      await tx.automationRule.update({
        where: { id },
        data: {
          name: draft.name, description: dto.description === undefined ? undefined : dto.description?.trim() || null, ownerId: auth.userId,
          triggerType: draft.triggerType, triggerConfig: draft.triggerConfig as Prisma.InputJsonValue,
          conditions: draft.conditions as unknown as Prisma.InputJsonValue, actions: draft.actions as unknown as Prisma.InputJsonValue,
          webhookSecretSealed: secret.sealed,
          nextScheduledAt: before.enabled ? this.nextSchedule(def, draft.triggerConfig) : null,
        },
      });
      await this.audit.forUser(auth, 'automation.rule.updated', { entityType: 'automation_rule', entityId: id, metadata: { fields: changed, ...(before.ownerId !== auth.userId ? { owner: { from: before.ownerId, to: auth.userId } } : {}) } }, tx);
    });
    return { ...(await this.get(auth, id)), ...(secret.plain ? { webhookSecret: secret.plain } : {}) };
  }

  async setEnabled(auth: AuthContext, id: string, enabled: boolean) {
    const r = await this.require(auth, id);
    const def = triggerDef(r.triggerType);
    if (enabled && (!def || !triggerAvailable(def, this.disabled()))) throw new BadRequestException('이 배포에서 사용할 수 없는 트리거라 켤 수 없습니다.');
    await this.prisma.automationRule.update({
      where: { id },
      data: {
        enabled, ...(enabled ? { pausedReason: null, pausedAt: null } : {}),
        nextScheduledAt: enabled && def ? this.nextSchedule(def, r.triggerConfig as Record<string, unknown>) : null,
      },
    });
    await this.audit.forUser(auth, enabled ? 'automation.rule.enabled' : 'automation.rule.disabled', { entityType: 'automation_rule', entityId: id, metadata: { name: r.name } });
    return this.get(auth, id);
  }

  /** 복제본은 꺼진 상태로 만들고, 복제한 사람이 소유자가 된다 (웹훅 비밀값은 새로 발급) */
  async duplicate(auth: AuthContext, id: string) {
    const r = await this.require(auth, id);
    return this.create(auth, {
      name: `${r.name} (복사본)`.slice(0, 100), description: r.description, enabled: false, triggerType: r.triggerType,
      triggerConfig: r.triggerConfig as Record<string, unknown>, conditions: r.conditions as unknown as Record<string, unknown>[], actions: r.actions as unknown as Record<string, unknown>[],
    });
  }

  async rotateSecret(auth: AuthContext, id: string) {
    const r = await this.require(auth, id);
    const actions = r.actions as unknown as AutomationAction[];
    if (!actions.some((a) => a.type === 'webhook')) throw new BadRequestException('웹훅 작업이 없는 규칙입니다.');
    if (this.runner.missingPermissions(auth, r.triggerType, actions).length) throw new ForbiddenException('이 규칙을 관리할 권한이 부족합니다.');
    const plain = `whsec_${randomBytes(24).toString('base64url')}`;
    await this.prisma.automationRule.update({ where: { id }, data: { webhookSecretSealed: seal(plain, WEBHOOK_SECRET_AAD) } });
    await this.audit.forUser(auth, 'automation.rule.secret_rotated', { entityType: 'automation_rule', entityId: id });
    return { webhookSecret: plain };
  }

  async remove(auth: AuthContext, id: string) {
    const r = await this.require(auth, id);
    await this.prisma.automationRule.update({ where: { id }, data: { deletedAt: new Date(), enabled: false, nextScheduledAt: null } });
    await this.audit.forUser(auth, 'automation.rule.deleted', { entityType: 'automation_rule', entityId: id, metadata: { name: r.name } });
    return { ok: true };
  }

  // ───────────── 실행 기록 ─────────────

  async runs(auth: AuthContext, id: string, q: RunQueryDto) {
    const rule = await this.require(auth, id);
    const def = triggerDef(rule.triggerType);
    // 트리거 내용을 볼 권한이 없는 열람자에게는 사건 내용·작업 결과 문구를 숨긴다
    const canSeeInput = !!def && auth.permissions.has(def.requiredPermission);
    const { skip, take, page, pageSize } = pageArgs(q);
    const where: Prisma.AutomationRunWhereInput = { ruleId: id, ...(q.status ? { status: q.status } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.automationRun.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.automationRun.count({ where }),
    ]);
    const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((v): v is string => !!v))];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const byId = new Map(actors.map((a) => [a.id, a.name]));
    return paginated(rows.map((r) => {
      const input = (r.input ?? {}) as Record<string, unknown>;
      const summary = def ? def.fields.filter((f) => f.type === 'string' && input[f.key]).slice(0, 2).map((f) => `${f.label}: ${String(input[f.key])}`).join(' · ') : '';
      const results = Array.isArray(r.actionResults) ? (r.actionResults as Record<string, unknown>[]) : [];
      return {
        id: r.id, status: r.status, eventType: r.eventType, depth: r.depth, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt,
        actor: r.actorUserId ? { id: r.actorUserId, name: byId.get(r.actorUserId) ?? '알 수 없음' } : null,
        viaAutomation: r.depth > 0,
        inputSummary: canSeeInput ? summary : '(권한이 없어 내용을 숨깁니다)',
        input: canSeeInput ? input : null,
        actionResults: canSeeInput ? results : results.map((x) => ({ index: x.index, type: x.type, status: x.status })),
        error: canSeeInput ? r.error : r.error ? '오류가 있습니다' : null,
        createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt,
      };
    }), total, page, pageSize);
  }

  // ───────────── 테스트 실행 ─────────────

  /** 예시 사건으로 조건·작업을 미리 본다. 아무것도 만들거나 보내지 않는다 (실행 기록도 남기지 않음) */
  async dryRun(auth: AuthContext, dto: DryRunDto) {
    const def0 = triggerDef(dto.triggerType);
    if (!def0) throw new BadRequestException('트리거를 선택하세요.');
    const draft: RuleDraft = {
      name: '테스트', triggerType: dto.triggerType, triggerConfig: normalizeTriggerConfig(def0, dto.triggerConfig),
      conditions: normalizeConditions(dto.conditions), actions: normalizeActions(dto.actions),
    };
    const errors = validateRule(draft);
    if (errors.length) return { valid: false, errors, matched: false, conditionResults: [], actions: [], payload: null, missingPermissions: [] };
    const def = def0;
    // 예시의 비어 있는 사용자 필드는 테스트하는 사람으로 채워 받는 사람을 확인할 수 있게 한다
    const sample: Record<string, unknown> = { ...def.sample };
    for (const f of def.fields) {
      if (f.type === 'user' && !sample[f.key]) sample[f.key] = auth.userId;
      if (f.type === 'users' && !(Array.isArray(sample[f.key]) && (sample[f.key] as unknown[]).length)) sample[f.key] = [auth.userId];
    }
    const payload = sanitizePayload(def, { ...sample, ...(dto.payload ?? {}) });
    const cond = evaluateConditions(draft.conditions, payload, def.fields);
    const actions = await this.actions.preview(draft.actions, { owner: auth, def, payload, now: new Date(), actorUserId: auth.userId });
    return {
      valid: true, errors: [], matched: cond.matched, conditionResults: cond.results, actions, payload,
      missingPermissions: this.runner.missingPermissions(auth, draft.triggerType, draft.actions),
    };
  }
}
