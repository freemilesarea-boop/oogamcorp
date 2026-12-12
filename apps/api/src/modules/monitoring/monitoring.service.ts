import { Injectable, Logger } from '@nestjs/common';
import { MonitorSource, Prisma, type CronRunStatus } from '@prisma/client';
import { AccessService } from '../../common/auth/access.service';
import { NotifyService } from '../../common/notify/notify.service';
import { trackPending } from '../../common/notify/push.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { MAX_MESSAGE, MAX_STACK, MAX_UA, cleanPath, fingerprint, hourBucket, scrub, stackFrames } from './monitoring.util';

export interface CaptureInput {
  source: MonitorSource;
  level?: 'error' | 'warning' | 'fatal';
  /** 이미 가린(scrub) 메시지 */
  message: string;
  stack?: string | null;
  route?: string | null;
  method?: string | null;
  statusCode?: number | null;
  organizationId?: string | null;
  userId?: string | null;
  requestId?: string | null;
  userAgent?: string | null;
}

const EVENT_EVERY_MS = 60_000; // 지문별 error_events 1건/분
const NOTIFY_EVERY_MS = 3_600_000; // 그룹별 알림 1건/시간
const MAX_REQUEST_MS = 600_000;

/** 보관 기간 */
export const RETENTION = { errorEventsDays: 30, requestMetricsDays: 90, cronRunsDays: 90, closedGroupsDays: 90 };

/** 기록 활성 여부. 테스트 환경은 기본 꺼짐(MONITORING_ENABLED=1 로 켬) — 다른 테스트의 알림·DB 상태를 건드리지 않게 */
export function monitoringEnabled(): boolean {
  const v = process.env.MONITORING_ENABLED;
  if (v !== undefined && v !== '') return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
  return loadConfig().env !== 'test';
}

/** 느린 요청 기준 (ms). SLOW_REQUEST_MS, 기본 1500 */
export function slowRequestMs(): number {
  const n = Number(process.env.SLOW_REQUEST_MS);
  return Number.isFinite(n) && n > 0 ? n : 1500;
}

/** Prisma 가 DateTime 을 저장하는 형식(UTC, timestamp without time zone)으로 원시 쿼리에 넘긴다 */
function pgTimestamp(d: Date): string {
  return d.toISOString().replace('T', ' ').replace('Z', '');
}

/**
 * 오류·느린 요청·크론 실행 기록. 모든 기록은 요청을 기다리게 하지 않는 fire-and-forget 이며
 * 실패해도 예외를 던지지 않는다(서버리스에서는 응답 후 after() 가 끝까지 기다린다).
 */
@Injectable()
export class MonitoringService {
  private readonly logger = new Logger('Monitoring');

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly access: AccessService,
  ) {}

  /** 오류 기록 (응답을 막지 않음) */
  captureError(input: CaptureInput): void {
    if (!monitoringEnabled()) return;
    try {
      trackPending(this.capture(input).catch((e: unknown) => this.logger.warn(`오류 기록 실패: ${(e as Error)?.message ?? e}`)));
    } catch {
      /* 기록 실패는 무시 */
    }
  }

  /** 느린 요청·5xx 집계 (라우트 템플릿 × 시간) */
  recordRequest(route: string, method: string, ms: number, statusCode: number): void {
    if (!monitoringEnabled()) return;
    const slow = ms >= slowRequestMs();
    const error = statusCode >= 500;
    if (!slow && !error) return;
    try {
      trackPending(this.upsertMetric(route, method, Math.min(Math.round(ms), MAX_REQUEST_MS), slow, error).catch((e: unknown) => this.logger.warn(`요청 지표 기록 실패: ${(e as Error)?.message ?? e}`)));
    } catch {
      /* 무시 */
    }
  }

  /** 크론 실행 결과 */
  recordCron(job: string, status: CronRunStatus, startedAt: Date, durationMs: number, error?: string): void {
    if (!monitoringEnabled()) return;
    try {
      trackPending(
        this.prisma.cronRun
          .create({ data: { job: job.slice(0, 60), status, startedAt, durationMs: Math.min(Math.round(durationMs), 2_147_000_000), error: error ? scrub(error).slice(0, 1000) : null } })
          .catch((e: unknown) => this.logger.warn(`크론 실행 기록 실패: ${(e as Error)?.message ?? e}`)),
      );
    } catch {
      /* 무시 */
    }
  }

  /** 백그라운드 작업 등록 (크론 후 보관 기간 정리 등) */
  runInBackground(fn: () => Promise<unknown>): void {
    try {
      trackPending(fn().catch((e: unknown) => this.logger.warn(`백그라운드 작업 실패: ${(e as Error)?.message ?? e}`)));
    } catch {
      /* 무시 */
    }
  }

  /** 기록 본체 — 테스트에서 직접 기다릴 수 있도록 공개 */
  async capture(input: CaptureInput): Promise<{ groupId: string; isNew: boolean; regressed: boolean; eventCreated: boolean }> {
    const now = new Date();
    const message = scrub(input.message || 'Unknown error').slice(0, MAX_MESSAGE);
    const frames = stackFrames(input.stack);
    const route = input.route ? input.route.slice(0, 300) : null;
    const fp = fingerprint(input.source, message, frames, route);
    const sel = { id: true, status: true, lastEventId: true } as const;

    let group = await this.prisma.errorGroup.findUnique({ where: { fingerprint: fp }, select: sel });
    let isNew = false;
    if (!group) {
      try {
        group = await this.prisma.errorGroup.create({
          data: {
            fingerprint: fp, source: input.source, level: input.level ?? 'error', message, route, method: input.method ?? null,
            statusCode: input.statusCode ?? null, firstSeenAt: now, lastSeenAt: now,
          },
          select: sel,
        });
        isNew = true;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        group = await this.prisma.errorGroup.findUniqueOrThrow({ where: { fingerprint: fp }, select: sel });
      }
    }
    // 해결 처리한 오류가 다시 나면 재발 → 열림으로 되돌린다
    const regressed = !isNew && group.status === 'RESOLVED';
    if (!isNew) {
      await this.prisma.errorGroup.update({
        where: { id: group.id },
        data: { occurrences: { increment: 1 }, lastSeenAt: now, ...(regressed ? { status: 'OPEN', statusChangedAt: now, statusChangedById: null } : {}) },
      });
    }

    let eventCreated = false;
    if (group.status !== 'IGNORED' || regressed) {
      // 지문별 1분에 1건만 행을 남기고, 그 사이 발생은 마지막 행의 repeats 에 더한다 (여러 인스턴스에서도 원자적으로 선점)
      const claim = await this.prisma.errorGroup.updateMany({
        where: { id: group.id, OR: [{ lastEventAt: null }, { lastEventAt: { lt: new Date(now.getTime() - EVENT_EVERY_MS) } }] },
        data: { lastEventAt: now },
      });
      if (claim.count) {
        const ev = await this.prisma.errorEvent.create({
          data: {
            groupId: group.id, organizationId: input.organizationId ?? null, source: input.source, level: input.level ?? 'error', message,
            stack: input.stack ? scrub(input.stack).slice(0, MAX_STACK) : null, route, method: input.method ?? null, statusCode: input.statusCode ?? null,
            userId: input.userId ?? null, requestId: input.requestId?.slice(0, 100) ?? null, userAgent: input.userAgent?.slice(0, MAX_UA) ?? null, fingerprint: fp,
          },
          select: { id: true },
        });
        await this.prisma.errorGroup.update({ where: { id: group.id }, data: { lastEventId: ev.id } });
        eventCreated = true;
      } else if (group.lastEventId) {
        await this.prisma.errorEvent.updateMany({ where: { id: group.lastEventId }, data: { repeats: { increment: 1 } } });
      }
    }

    if (isNew || regressed) await this.notifyMonitors(group.id, message, input, regressed, now);
    return { groupId: group.id, isNew, regressed, eventCreated };
  }

  /** 새 오류·재발 알림 — 그룹당 1시간에 1건 (폭주 시에도) */
  private async notifyMonitors(groupId: string, message: string, input: CaptureInput, regressed: boolean, now: Date): Promise<void> {
    const claim = await this.prisma.errorGroup.updateMany({
      where: { id: groupId, OR: [{ lastNotifiedAt: null }, { lastNotifiedAt: { lt: new Date(now.getTime() - NOTIFY_EVERY_MS) } }] },
      data: { lastNotifiedAt: now },
    });
    if (!claim.count) return;
    const orgIds = input.organizationId
      ? [input.organizationId]
      : (await this.prisma.organization.findMany({ select: { id: true }, take: 20 })).map((o) => o.id);
    const where = input.source === 'WEB' ? '화면' : input.source === 'CRON' ? '예약 작업' : 'API';
    for (const organizationId of orgIds) {
      const userIds = await this.access.usersWithPermission(organizationId, 'system.monitor');
      if (!userIds.length) continue;
      await this.notify.send({
        organizationId,
        userIds,
        type: 'SYSTEM',
        title: `${regressed ? '해결한 오류 재발' : '새 오류 발생'} (${where})`,
        body: `${input.method ? `${input.method} ` : ''}${input.route ?? ''}${input.route ? ' · ' : ''}${message}`.slice(0, 300),
        link: `/admin/system?group=${groupId}`,
      });
    }
  }

  private async upsertMetric(route: string, method: string, ms: number, slow: boolean, error: boolean): Promise<void> {
    const bucket = pgTimestamp(hourBucket(new Date()));
    const r = cleanPath(route) ?? '(unknown)';
    await this.prisma.$executeRaw`
      INSERT INTO "request_metrics" ("id", "route", "method", "bucket", "count", "totalMs", "maxMs", "slowCount", "errorCount", "updatedAt")
      VALUES (gen_random_uuid(), ${r}, ${method.slice(0, 10)}, ${bucket}::timestamp(3), 1, ${ms}, ${ms}, ${slow ? 1 : 0}, ${error ? 1 : 0}, ${pgTimestamp(new Date())}::timestamp(3))
      ON CONFLICT ("route", "method", "bucket") DO UPDATE SET
        "count" = "request_metrics"."count" + 1,
        "totalMs" = LEAST("request_metrics"."totalMs"::bigint + EXCLUDED."totalMs", 2147000000)::int,
        "maxMs" = GREATEST("request_metrics"."maxMs", EXCLUDED."maxMs"),
        "slowCount" = "request_metrics"."slowCount" + EXCLUDED."slowCount",
        "errorCount" = "request_metrics"."errorCount" + EXCLUDED."errorCount",
        "updatedAt" = EXCLUDED."updatedAt"`;
  }

  /** 보관 기간이 지난 모니터링 데이터 삭제 (매일 크론에서 호출) */
  async cleanupRetention(now = new Date()) {
    const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const events = await this.prisma.errorEvent.deleteMany({ where: { createdAt: { lt: days(RETENTION.errorEventsDays) } } });
    const metrics = await this.prisma.requestMetric.deleteMany({ where: { bucket: { lt: days(RETENTION.requestMetricsDays) } } });
    const crons = await this.prisma.cronRun.deleteMany({ where: { startedAt: { lt: days(RETENTION.cronRunsDays) } } });
    // 오래전에 마지막으로 발생한 해결·무시 그룹 (열린 그룹은 남긴다)
    const groups = await this.prisma.errorGroup.deleteMany({ where: { status: { not: 'OPEN' }, lastSeenAt: { lt: days(RETENTION.closedGroupsDays) } } });
    return { errorEvents: events.count, requestMetrics: metrics.count, cronRuns: crons.count, errorGroups: groups.count };
  }
}
