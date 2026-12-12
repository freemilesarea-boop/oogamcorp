import { Injectable, NotFoundException } from '@nestjs/common';
import { ErrorGroupStatus, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { CRON_JOBS, overdueAfterMinutes } from './cron-jobs';
import type { ErrorGroupQueryDto, Period } from './dto/monitoring.dto';
import { RETENTION, slowRequestMs } from './monitoring.service';

const PERIOD_MS: Record<Exclude<Period, 'all'>, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, '90d': 90 * 86_400_000 };

export function sinceOf(period: Period | undefined, now = new Date()): Date | undefined {
  if (!period || period === 'all') return undefined;
  return new Date(now.getTime() - PERIOD_MS[period]);
}

export type CronHealth = 'ok' | 'failing' | 'overdue' | 'never' | 'disabled';

/** 시스템 상태 화면 조회·조치 (system.monitor). 오류 데이터는 조직 구분이 없는 시스템 전역 데이터다 */
@Injectable()
export class MonitoringAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async summary() {
    const now = new Date();
    const since = sinceOf('24h', now)!;
    const t0 = Date.now();
    let dbLatencyMs: number | null = null;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbLatencyMs = Date.now() - t0;
    } catch {
      dbLatencyMs = null;
    }
    const [events, newGroups, openGroups, slowRoutes, crons] = await Promise.all([
      this.prisma.errorEvent.aggregate({ where: { createdAt: { gte: since } }, _count: true, _sum: { repeats: true } }),
      this.prisma.errorGroup.count({ where: { firstSeenAt: { gte: since } } }),
      this.prisma.errorGroup.count({ where: { status: 'OPEN' } }),
      this.slowRoutes('24h', 5),
      this.crons(now),
    ]);
    return {
      errors24h: events._count + (events._sum.repeats ?? 0),
      newGroups24h: newGroups,
      openGroups,
      slowRoutes,
      cron: {
        total: crons.filter((c) => c.health !== 'disabled').length,
        ok: crons.filter((c) => c.health === 'ok').length,
        problems: crons.filter((c) => c.health === 'failing' || c.health === 'overdue').length,
      },
      dbLatencyMs,
      slowRequestMs: slowRequestMs(),
      retention: RETENTION,
      generatedAt: now.toISOString(),
    };
  }

  async listGroups(q: ErrorGroupQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const since = sinceOf(q.period ?? '7d');
    const where: Prisma.ErrorGroupWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.source ? { source: q.source } : {}),
      ...(since ? { lastSeenAt: { gte: since } } : {}),
      ...(q.q ? { OR: [{ message: { contains: q.q, mode: 'insensitive' } }, { route: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.errorGroup.findMany({
        where,
        orderBy: q.sort === 'occurrences' ? { occurrences: 'desc' } : { lastSeenAt: 'desc' },
        skip, take,
        select: {
          id: true, source: true, level: true, message: true, route: true, method: true, statusCode: true, status: true,
          occurrences: true, firstSeenAt: true, lastSeenAt: true, statusChangedAt: true,
        },
      }),
      this.prisma.errorGroup.count({ where }),
    ]);
    return paginated(rows, total, page, pageSize);
  }

  async groupDetail(id: string) {
    const group = await this.prisma.errorGroup.findUnique({ where: { id } });
    if (!group) throw new NotFoundException('오류 그룹을 찾을 수 없습니다.');
    const events = await this.prisma.errorEvent.findMany({
      where: { groupId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, createdAt: true, message: true, stack: true, route: true, method: true, statusCode: true, userId: true, requestId: true, userAgent: true, repeats: true, source: true },
    });
    const userIds = [...new Set([...events.map((e) => e.userId), group.statusChangedById].filter((v): v is string => !!v))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const u = new Map(users.map((x) => [x.id, x]));
    const { fingerprint: _fp, lastEventId: _le, lastEventAt: _la, lastNotifiedAt: _ln, ...rest } = group;
    return {
      ...rest,
      statusChangedBy: group.statusChangedById ? u.get(group.statusChangedById) ?? null : null,
      events: events.map((e) => ({ ...e, user: e.userId ? u.get(e.userId) ?? null : null })),
    };
  }

  async setStatus(auth: AuthContext, id: string, status: ErrorGroupStatus) {
    const group = await this.prisma.errorGroup.findUnique({ where: { id }, select: { id: true, status: true, message: true } });
    if (!group) throw new NotFoundException('오류 그룹을 찾을 수 없습니다.');
    if (group.status === status) return { id, status };
    const now = new Date();
    await this.prisma.errorGroup.update({ where: { id }, data: { status, statusChangedAt: now, statusChangedById: auth.userId } });
    const action = status === 'RESOLVED' ? 'resolved' : status === 'IGNORED' ? 'ignored' : 'reopened';
    await this.audit.forUser(auth, `system.error_group.${action}`, { entityType: 'error_group', entityId: id, metadata: { from: group.status, to: status, message: group.message.slice(0, 200) } });
    return { id, status };
  }

  /** 느린 라우트 (기간 합계, 최대 처리 시간 순) */
  async slowRoutes(period: Period = '24h', limit = 50) {
    const since = sinceOf(period);
    const rows = await this.prisma.requestMetric.groupBy({
      by: ['route', 'method'],
      where: since ? { bucket: { gte: since } } : {},
      _sum: { count: true, totalMs: true, slowCount: true, errorCount: true },
      _max: { maxMs: true, bucket: true },
      orderBy: { _max: { maxMs: 'desc' } },
      take: limit,
    });
    return rows.map((r) => ({
      route: r.route,
      method: r.method,
      count: r._sum.count ?? 0,
      slowCount: r._sum.slowCount ?? 0,
      errorCount: r._sum.errorCount ?? 0,
      avgMs: r._sum.count ? Math.round((r._sum.totalMs ?? 0) / r._sum.count) : 0,
      maxMs: r._max.maxMs ?? 0,
      lastSeenAt: r._max.bucket,
    }));
  }

  /** 크론 작업별 마지막 실행·상태 */
  async crons(now = new Date()) {
    const cfg = loadConfig();
    const since24h = sinceOf('24h', now)!;
    return Promise.all(
      CRON_JOBS.map(async (job) => {
        const [last, lastSuccess, failures24h] = await Promise.all([
          this.prisma.cronRun.findFirst({ where: { job: job.key }, orderBy: { startedAt: 'desc' } }),
          this.prisma.cronRun.findFirst({ where: { job: job.key, status: 'SUCCESS' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
          this.prisma.cronRun.count({ where: { job: job.key, status: 'FAILED', startedAt: { gte: since24h } } }),
        ]);
        const enabled = job.enabled(cfg);
        const overdue = !!last && now.getTime() - last.startedAt.getTime() > overdueAfterMinutes(job.intervalMinutes) * 60_000;
        let health: CronHealth;
        if (!enabled) health = 'disabled';
        else if (!last) health = 'never';
        else if (last.status === 'FAILED') health = 'failing';
        else if (overdue) health = 'overdue';
        else health = 'ok';
        return {
          key: job.key, label: job.label, path: job.path, schedule: job.schedule, intervalMinutes: job.intervalMinutes, enabled, health,
          lastRun: last ? { status: last.status, startedAt: last.startedAt, durationMs: last.durationMs, error: last.error } : null,
          lastSuccessAt: lastSuccess?.startedAt ?? null,
          failures24h,
        };
      }),
    );
  }
}
