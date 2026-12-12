import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type ReportNoteKind, type ReportSeverity, type ReportStatus } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TasksService } from '../projects/tasks.service';
import type {
  BulkUpdateReportsDto, CreateReportNoteDto, CreateTaskFromReportDto, ReportGroupsQueryDto, ReportStatsQueryDto, UpdateReportDto,
} from './dto/integrations.dto';
import {
  AUTO_RESOLVE_RULES, decodeGroupKey, encodeGroupKey, kstYmd, normalizeTitle, OPEN_STATUSES, reportLink, sameSubject, SEVERITY_RANK, STATUS_LABELS, type GroupIdentity,
} from './report-rules';

const DAY_MS = 24 * 3_600_000;
/** 묶어 보기·통계에서 한 번에 읽는 최대 건수 (보호용 상한) */
const SCAN_LIMIT = 20_000;
/** 묶음 key 로 리포트를 찾을 때 최대 건수 */
const GROUP_MATCH_LIMIT = 1_000;
const TASK_BODY_LIMIT = 3_000;

interface ChangeTarget {
  id: string;
  title: string;
  status: ReportStatus;
  assigneeId: string | null;
}

interface ChangeInput {
  status?: ReportStatus;
  /** undefined: 변경 없음, null: 해제 */
  assigneeId?: string | null;
}

/** 받은 리포트 처리 흐름: 상태·담당자, 메모, 묶어 보기, 통계, 업무 등록, 자동 해결 */
@Injectable()
export class ReportWorkflowService {
  private readonly logger = new Logger(ReportWorkflowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
  ) {}

  // ───────────── 상태·담당자 ─────────────

  /** 담당자로 지정할 수 있는 사람 (reports.read 를 가진 활성 구성원) */
  async assignees(auth: AuthContext) {
    const ids = await this.access.usersWithPermission(auth.organizationId, 'reports.read');
    if (!ids.length) return [];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } });
    return users;
  }

  private async assertAssignee(organizationId: string, assigneeId: string | null | undefined) {
    if (!assigneeId) return;
    const ids = await this.access.usersWithPermission(organizationId, 'reports.read');
    if (!ids.includes(assigneeId)) throw new BadRequestException('담당자는 받은 리포트 열람 권한이 있는 활성 구성원이어야 합니다.');
  }

  async update(auth: AuthContext, id: string, dto: UpdateReportDto) {
    if (dto.status === undefined && dto.assigneeId === undefined) throw new BadRequestException('바꿀 상태나 담당자를 지정하세요.');
    const r = await this.prisma.inboundReport.findFirst({
      where: { id, organizationId: auth.organizationId },
      select: { id: true, title: true, status: true, assigneeId: true },
    });
    if (!r) throw new NotFoundException('리포트를 찾을 수 없습니다.');
    await this.assertAssignee(auth.organizationId, dto.assigneeId);
    const changed = await this.applyChange(auth.organizationId, auth, [r], dto);
    if (changed.statusIds.length || changed.assignIds.length) {
      await this.audit.forUser(auth, 'integration.report.updated', {
        entityType: 'inbound_report',
        entityId: id,
        metadata: {
          ...(changed.statusIds.length ? { status: { from: r.status, to: dto.status } } : {}),
          ...(changed.assignIds.length ? { assigneeId: { from: r.assigneeId, to: dto.assigneeId ?? null } } : {}),
        },
      });
    }
    return this.prisma.inboundReport.findUniqueOrThrow({
      where: { id },
      select: { id: true, status: true, assigneeId: true, resolvedAt: true, resolvedById: true, statusChangedAt: true, assignee: { select: { id: true, name: true } } },
    });
  }

  async bulk(auth: AuthContext, dto: BulkUpdateReportsDto) {
    if (dto.status === undefined && dto.assigneeId === undefined) throw new BadRequestException('바꿀 상태나 담당자를 지정하세요.');
    if (!dto.ids?.length && !dto.groupKey) throw new BadRequestException('대상 리포트(ids) 또는 묶음(groupKey)을 지정하세요.');
    let ids = dto.ids ?? [];
    if (dto.groupKey) {
      const g = decodeGroupKey(dto.groupKey);
      if (!g) throw new BadRequestException('묶음 key 가 올바르지 않습니다.');
      const groupIds = await this.idsInGroup(auth.organizationId, g, true);
      ids = dto.ids?.length ? ids.filter((x) => groupIds.includes(x)) : groupIds;
    }
    await this.assertAssignee(auth.organizationId, dto.assigneeId);
    const rows = ids.length
      ? await this.prisma.inboundReport.findMany({
        where: { id: { in: ids }, organizationId: auth.organizationId },
        select: { id: true, title: true, status: true, assigneeId: true },
      })
      : [];
    const changed = await this.applyChange(auth.organizationId, auth, rows, dto);
    await this.audit.forUser(auth, 'integration.report.bulk_updated', {
      entityType: 'inbound_report',
      metadata: {
        count: rows.length,
        statusChanged: changed.statusIds.length,
        assigneeChanged: changed.assignIds.length,
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.assigneeId !== undefined ? { assigneeId: dto.assigneeId } : {}),
        ...(dto.groupKey ? { group: true } : {}),
      },
    });
    return { matched: rows.length, statusChanged: changed.statusIds.length, assigneeChanged: changed.assignIds.length };
  }

  /**
   * 상태·담당자를 바꾸고 시스템 기록을 남긴다. actor=null 은 자동 처리.
   * 실제로 값이 달라진 리포트만 바꾼다.
   */
  async applyChange(
    organizationId: string,
    actor: AuthContext | null,
    rows: ChangeTarget[],
    input: ChangeInput,
    opts: { statusNote?: string; meta?: Record<string, unknown> } = {},
  ): Promise<{ statusIds: string[]; assignIds: string[] }> {
    const now = new Date();
    const statusRows = input.status !== undefined ? rows.filter((r) => r.status !== input.status) : [];
    const assignRows = input.assigneeId !== undefined ? rows.filter((r) => r.assigneeId !== (input.assigneeId ?? null)) : [];
    if (!statusRows.length && !assignRows.length) return { statusIds: [], assignIds: [] };

    let assigneeName: string | null = null;
    if (assignRows.length && input.assigneeId) {
      assigneeName = (await this.prisma.user.findUnique({ where: { id: input.assigneeId }, select: { name: true } }))?.name ?? null;
    }
    const authorId = actor?.userId ?? null;
    const notes: Prisma.InboundReportNoteCreateManyInput[] = [];
    for (const r of statusRows) {
      const to = input.status as ReportStatus;
      notes.push({
        reportId: r.id,
        authorId,
        kind: 'STATUS' satisfies ReportNoteKind,
        body: opts.statusNote ?? `상태 변경: ${STATUS_LABELS[r.status]} → ${STATUS_LABELS[to]}`,
        meta: { from: r.status, to, ...(opts.meta ?? {}) } as Prisma.InputJsonValue,
        // 같은 요청 안의 기록 순서를 유지 (상태 → 담당자)
        createdAt: new Date(now.getTime() + notes.length),
      });
    }
    for (const r of assignRows) {
      notes.push({
        reportId: r.id,
        authorId,
        kind: 'ASSIGN' satisfies ReportNoteKind,
        body: input.assigneeId ? `담당자 지정: ${assigneeName ?? '알 수 없음'}` : '담당자 해제',
        meta: { from: r.assigneeId, to: input.assigneeId ?? null } as Prisma.InputJsonValue,
        // 같은 요청 안의 기록 순서를 유지 (상태 → 담당자)
        createdAt: new Date(now.getTime() + notes.length),
      });
    }

    await this.prisma.$transaction(async (tx) => {
      if (statusRows.length) {
        const to = input.status as ReportStatus;
        await tx.inboundReport.updateMany({
          where: { id: { in: statusRows.map((r) => r.id) } },
          data: {
            status: to,
            statusChangedAt: now,
            ...(to === 'RESOLVED' ? { resolvedAt: now, resolvedById: authorId } : { resolvedAt: null, resolvedById: null }),
          },
        });
      }
      if (assignRows.length) {
        await tx.inboundReport.updateMany({ where: { id: { in: assignRows.map((r) => r.id) } }, data: { assigneeId: input.assigneeId ?? null } });
      }
      await tx.inboundReportNote.createMany({ data: notes });
    });

    // 새 담당자에게 알림 (본인이 스스로 맡은 경우는 NotifyService 가 건너뜀)
    if (assignRows.length && input.assigneeId) {
      try {
        const first = assignRows[0];
        await this.notify.send({
          organizationId,
          userIds: [input.assigneeId],
          actorId: actor?.userId,
          type: 'REPORT',
          title: assignRows.length === 1 ? `리포트 담당자로 지정되었습니다: ${first.title}` : `리포트 ${assignRows.length}건의 담당자로 지정되었습니다`,
          body: actor ? `${actor.name} 님이 담당자로 지정했습니다.` : undefined,
          link: reportLink(first.id),
          entityId: first.id,
        });
      } catch (e) {
        this.logger.error(`담당자 알림 실패: ${(e as Error).message}`);
      }
    }
    return { statusIds: statusRows.map((r) => r.id), assignIds: assignRows.map((r) => r.id) };
  }

  // ───────────── 메모 ─────────────

  private async requireReport(auth: AuthContext, id: string) {
    const r = await this.prisma.inboundReport.findFirst({
      where: { id, organizationId: auth.organizationId },
      select: { id: true, title: true, body: true, source: true, kind: true, severity: true, assigneeId: true, status: true },
    });
    if (!r) throw new NotFoundException('리포트를 찾을 수 없습니다.');
    return r;
  }

  async notes(auth: AuthContext, id: string) {
    await this.requireReport(auth, id);
    const rows = await this.prisma.inboundReportNote.findMany({ where: { reportId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const authorIds = [...new Set(rows.map((n) => n.authorId).filter((v): v is string => !!v))];
    const users = authorIds.length ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } }) : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((n) => ({ ...n, author: n.authorId ? byId.get(n.authorId) ?? null : null }));
  }

  async addNote(auth: AuthContext, id: string, dto: CreateReportNoteDto) {
    const r = await this.requireReport(auth, id);
    const note = await this.prisma.inboundReportNote.create({ data: { reportId: id, authorId: auth.userId, kind: 'NOTE', body: dto.body } });
    if (r.assigneeId && r.assigneeId !== auth.userId) {
      try {
        await this.notify.send({
          organizationId: auth.organizationId,
          userIds: [r.assigneeId],
          actorId: auth.userId,
          type: 'REPORT',
          title: `담당 리포트에 메모가 달렸습니다: ${r.title}`,
          body: `${auth.name}: ${dto.body}`,
          link: reportLink(id),
          entityId: id,
        });
      } catch (e) {
        this.logger.error(`메모 알림 실패: ${(e as Error).message}`);
      }
    }
    return { ...note, author: { id: auth.userId, name: auth.name } };
  }

  // ───────────── 묶어 보기 ─────────────

  async groups(auth: AuthContext, q: ReportGroupsQueryDto) {
    const days = q.days ?? 7;
    const since = new Date(Date.now() - days * DAY_MS);
    const rows = await this.prisma.inboundReport.findMany({
      where: { organizationId: auth.organizationId, createdAt: { gte: since }, ...(q.source ? { source: q.source } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SCAN_LIMIT,
      select: { id: true, source: true, kind: true, title: true, severity: true, status: true, occurredAt: true, createdAt: true },
    });
    const map = new Map<string, {
      key: string; source: string; kind: string | null; pattern: string; title: string; latestId: string;
      count: number; openCount: number; firstAt: Date; lastAt: Date; maxSeverity: ReportSeverity;
    }>();
    for (const r of rows) {
      const identity: GroupIdentity = { source: r.source, kind: r.kind, pattern: normalizeTitle(r.title) };
      const key = encodeGroupKey(identity);
      const open = OPEN_STATUSES.includes(r.status) ? 1 : 0;
      const g = map.get(key);
      if (!g) {
        // rows 는 최신순이므로 처음 본 리포트가 최신
        map.set(key, {
          key, ...identity, title: r.title, latestId: r.id, count: 1, openCount: open, firstAt: r.occurredAt, lastAt: r.occurredAt, maxSeverity: r.severity,
        });
        continue;
      }
      g.count += 1;
      g.openCount += open;
      if (r.occurredAt < g.firstAt) g.firstAt = r.occurredAt;
      if (r.occurredAt > g.lastAt) g.lastAt = r.occurredAt;
      if (SEVERITY_RANK[r.severity] > SEVERITY_RANK[g.maxSeverity]) g.maxSeverity = r.severity;
    }
    let groups = [...map.values()];
    if (q.open) groups = groups.filter((g) => g.openCount > 0);
    groups.sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
    return { days, since, truncated: rows.length >= SCAN_LIMIT, groups };
  }

  /** 묶음에 속한 리포트 id (최신순, 상한 있음). openOnly 면 열린 것만 */
  async idsInGroup(organizationId: string, g: GroupIdentity, openOnly = false): Promise<string[]> {
    const rows = await this.prisma.inboundReport.findMany({
      where: { organizationId, source: g.source, kind: g.kind, ...(openOnly ? { status: { in: OPEN_STATUSES } } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SCAN_LIMIT,
      select: { id: true, title: true },
    });
    return rows.filter((r) => normalizeTitle(r.title) === g.pattern).slice(0, GROUP_MATCH_LIMIT).map((r) => r.id);
  }

  // ───────────── 통계 ─────────────

  async stats(auth: AuthContext, q: ReportStatsQueryDto) {
    const days = q.days ?? 30;
    const now = new Date();
    const todayYmd = kstYmd(now);
    // KST 자정 기준으로 days 일 (오늘 포함)
    const startYmd = kstYmd(new Date(now.getTime() - (days - 1) * DAY_MS));
    const since = new Date(`${startYmd}T00:00:00+09:00`);
    const base: Prisma.InboundReportWhereInput = { organizationId: auth.organizationId, ...(q.source ? { source: q.source } : {}) };
    const [rows, open, resolved] = await Promise.all([
      this.prisma.inboundReport.findMany({ where: { ...base, createdAt: { gte: since } }, take: SCAN_LIMIT, select: { createdAt: true, severity: true, kind: true, status: true } }),
      this.prisma.inboundReport.count({ where: { ...base, status: { in: OPEN_STATUSES } } }),
      this.prisma.inboundReport.findMany({
        where: { ...base, status: 'RESOLVED', resolvedAt: { gte: since } },
        take: SCAN_LIMIT,
        select: { createdAt: true, occurredAt: true, resolvedAt: true },
      }),
    ]);
    const daily = new Map<string, Record<ReportSeverity, number>>();
    for (let t = since.getTime(); kstYmd(new Date(t)) <= todayYmd; t += DAY_MS) {
      daily.set(kstYmd(new Date(t)), { INFO: 0, SUCCESS: 0, WARNING: 0, ERROR: 0 });
    }
    const bySeverity: Record<ReportSeverity, number> = { INFO: 0, SUCCESS: 0, WARNING: 0, ERROR: 0 };
    const kinds = new Map<string, { kind: string | null; count: number; open: number }>();
    for (const r of rows) {
      const day = daily.get(kstYmd(r.createdAt));
      if (day) day[r.severity] += 1;
      bySeverity[r.severity] += 1;
      const k = r.kind ?? '';
      const e = kinds.get(k) ?? { kind: r.kind, count: 0, open: 0 };
      e.count += 1;
      if (OPEN_STATUSES.includes(r.status)) e.open += 1;
      kinds.set(k, e);
    }
    const durations = resolved
      .filter((r) => r.resolvedAt)
      .map((r) => (r.resolvedAt as Date).getTime() - Math.min(r.createdAt.getTime(), r.occurredAt.getTime()))
      .filter((ms) => ms >= 0);
    const mttrHours = durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length / 3_600_000) * 10) / 10 : null;
    return {
      days,
      from: startYmd,
      to: todayYmd,
      total: rows.length,
      open,
      resolvedCount: durations.length,
      mttrHours,
      bySeverity,
      daily: [...daily.entries()].map(([date, c]) => ({ date, ...c, total: c.INFO + c.SUCCESS + c.WARNING + c.ERROR })),
      byKind: [...kinds.values()].sort((a, b) => b.count - a.count),
    };
  }

  // ───────────── 업무로 만들기 ─────────────

  async createTask(auth: AuthContext, id: string, dto: CreateTaskFromReportDto) {
    const r = await this.requireReport(auth, id);
    const link = reportLink(id);
    const body = r.body.length > TASK_BODY_LIMIT ? `${r.body.slice(0, TASK_BODY_LIMIT)}…` : r.body;
    const description = [
      `받은 리포트에서 등록한 업무입니다.`,
      `리포트: [${r.source}] ${r.title}`,
      `링크: ${link}`,
      ...(body ? ['', '---', '', body] : []),
    ].join('\n');
    const title = (dto.title ?? `[${r.source}] ${r.title}`).slice(0, 300);
    // 업무 생성 규칙(프로젝트 권한·담당자 검증·배정 알림)은 TasksService 를 그대로 따른다
    const task = await this.tasks.create(auth, {
      title,
      projectId: dto.projectId,
      description,
      assigneeIds: dto.assigneeIds,
      dueDate: dto.dueDate,
      priority: r.severity === 'ERROR' ? 'HIGH' : undefined,
    });
    const taskLink = task.projectId ? `/admin/projects/${task.projectId}?task=${task.id}` : `/admin/my-tasks?task=${task.id}`;
    const note = await this.prisma.inboundReportNote.create({
      data: {
        reportId: id,
        authorId: auth.userId,
        kind: 'TASK',
        body: `업무로 등록: ${task.title}`,
        meta: { taskId: task.id, projectId: task.projectId, link: taskLink },
      },
    });
    await this.audit.forUser(auth, 'integration.report.task_created', { entityType: 'inbound_report', entityId: id, metadata: { taskId: task.id, projectId: task.projectId } });
    return { task: { id: task.id, title: task.title, projectId: task.projectId, link: taskLink }, note: { ...note, author: { id: auth.userId, name: auth.name } } };
  }

  // ───────────── 자동 해결 ─────────────

  /**
   * 복구 알림(up)이 들어오면 같은 조직·출처의 열린 장애 알림(down) 중 대상이 같은 것을 해결 처리한다.
   * 실패해도 수신은 계속되도록 호출부에서 감싼다.
   */
  async autoResolve(report: { id: string; organizationId: string; source: string; kind: string | null; title: string; dedupeKey: string | null }): Promise<string[]> {
    const rule = AUTO_RESOLVE_RULES.find((x) => x.up === report.kind);
    if (!rule) return [];
    const candidates = await this.prisma.inboundReport.findMany({
      where: {
        organizationId: report.organizationId,
        source: report.source,
        kind: rule.down,
        status: { in: OPEN_STATUSES },
        id: { not: report.id },
        createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, title: true, dedupeKey: true, status: true, assigneeId: true },
    });
    const targets = candidates.filter((c) => sameSubject(report, c, rule));
    if (!targets.length) return [];
    const { statusIds } = await this.applyChange(report.organizationId, null, targets, { status: 'RESOLVED' }, {
      statusNote: '복구 알림으로 자동 해결',
      meta: { byReportId: report.id, auto: true },
    });
    if (statusIds.length) {
      await this.audit.log({
        action: 'integration.report.auto_resolved',
        organizationId: report.organizationId,
        actorId: null,
        entityType: 'inbound_report',
        entityId: report.id,
        metadata: { resolvedIds: statusIds, rule: `${rule.down}→${rule.up}` },
      });
    }
    return statusIds;
  }
}
