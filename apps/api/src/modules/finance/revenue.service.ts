import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { kstTodayYmd } from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';
import { paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RevenueEntriesQueryDto, RevenueIngestDto, RevenueQueryDto } from './dto/revenue.dto';
import { REVENUE_SOURCES, alternatePoolerUrl, configuredRevenueFeeds, feedConnectionUrl, pushSourceFor, redactError } from './revenue-sources';

/** 서비스 DB 의 oogam_feed.revenue 한 줄 (금액·시각은 문자열로 받아 정밀도·시간대 문제를 피한다) */
export interface FeedRow {
  external_id: string;
  category: string;
  product: string | null;
  amount: string;
  refund_amount: string;
  status: string;
  paid_at: string;
  canceled_at: string | null;
  payapp_mul_no: string | null;
  updated_at: string | null;
}

/** 한 번에 읽는 최대 행 수 (이상하게 많으면 멈추고 오류로 남긴다) */
const MAX_FEED_ROWS = 200_000;
const CHUNK = 1000;
const STATUSES = new Set(['PAID', 'CANCELED', 'REFUNDED']);

const FEED_SQL = `
  SELECT external_id::text, category::text, product::text,
         coalesce(amount, 0)::numeric(18,2)::text AS amount, coalesce(refund_amount, 0)::numeric(18,2)::text AS refund_amount,
         upper(status::text) AS status,
         to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS paid_at,
         to_char(canceled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS canceled_at,
         payapp_mul_no::text,
         to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
  FROM oogam_feed.revenue
  WHERE paid_at IS NOT NULL
  LIMIT ${MAX_FEED_ROWS + 1}`;

export type FeedReader = (url: string) => Promise<FeedRow[]>;

/** 서비스 DB 에 잠깐 접속해 뷰를 읽고 바로 끊는다 */
export const readFeedWithPrisma: FeedReader = async (url) => {
  const attempt = async (u: string) => {
    const client = new PrismaClient({ datasourceUrl: feedConnectionUrl(u), log: [] });
    try {
      return await client.$queryRawUnsafe<FeedRow[]>(FEED_SQL);
    } finally {
      await client.$disconnect().catch(() => undefined);
    }
  };
  try {
    return await attempt(url);
  } catch (e) {
    const alt = alternatePoolerUrl(url);
    if (alt && isPoolerTenantMissing((e as Error).message)) return attempt(alt);
    throw e;
  }
};

/** 풀러가 프로젝트를 못 찾을 때의 오류 ("tenant or user not found" / "(ENOTFOUND) tenant/user … not found") */
export function isPoolerTenantMissing(message: string): boolean {
  return /tenant(?:\/| or )user\b[\s\S]*?not found/i.test(message);
}

/** 'YYYY-MM-DD' (한국 날짜) → 그날 0시(KST)의 UTC 시각 */
function kstStart(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+09:00`);
}
function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const label = (key: string) => REVENUE_SOURCES.find((s) => s.key === key)?.label ?? key;

/** 행 검증: 금액·상태·결제 시각이 이상한 줄은 버린다 */
export function cleanFeedRows(rows: FeedRow[]): FeedRow[] {
  const seen = new Set<string>();
  const out: FeedRow[] = [];
  for (const r of rows) {
    const id = (r.external_id ?? '').trim().slice(0, 200);
    if (!id || seen.has(id)) continue;
    if (!/^-?\d+(\.\d+)?$/.test(r.amount ?? '') || !/^-?\d+(\.\d+)?$/.test(r.refund_amount ?? '0')) continue;
    if (!r.paid_at || Number.isNaN(Date.parse(r.paid_at))) continue;
    const status = STATUSES.has((r.status ?? '').toUpperCase()) ? r.status.toUpperCase() : 'PAID';
    seen.add(id);
    out.push({
      ...r,
      external_id: id,
      category: (r.category ?? '기타').trim().slice(0, 60) || '기타',
      product: r.product ? r.product.trim().slice(0, 200) : null,
      status,
      canceled_at: r.canceled_at && !Number.isNaN(Date.parse(r.canceled_at)) ? r.canceled_at : null,
      updated_at: r.updated_at && !Number.isNaN(Date.parse(r.updated_at)) ? r.updated_at : null,
      payapp_mul_no: r.payapp_mul_no ? String(r.payapp_mul_no).slice(0, 100) : null,
    });
  }
  return out;
}

@Injectable()
export class RevenueService {
  private readonly logger = new Logger(RevenueService.name);
  /** 테스트에서 바꿔 끼울 수 있게 */
  reader: FeedReader = readFeedWithPrisma;

  constructor(private readonly prisma: PrismaService) {}

  // ───────────── 동기화 ─────────────

  /** 크론: 회사 조직(가장 먼저 만든 조직) 기준으로 모든 서비스를 읽어 온다 */
  async runCron() {
    const org = await this.prisma.organization.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (!org) return { synced: [] };
    return this.syncAll(org.id);
  }

  async syncNow(auth: AuthContext) {
    return this.syncAll(auth.organizationId);
  }

  async syncAll(organizationId: string) {
    const feeds = configuredRevenueFeeds();
    const synced: { source: string; ok: boolean; rows?: number; error?: string }[] = [];
    for (const [source, url] of Object.entries(feeds)) {
      synced.push(await this.syncSource(organizationId, source, url));
    }
    return { synced };
  }

  async syncSource(organizationId: string, source: string, url: string) {
    const now = new Date();
    try {
      const raw = await this.reader(url);
      if (raw.length > MAX_FEED_ROWS) throw new Error(`행이 너무 많습니다 (${MAX_FEED_ROWS}건 초과)`);
      const rows = cleanFeedRows(raw);
      await this.prisma.$transaction(async (tx) => {
        for (let i = 0; i < rows.length; i += CHUNK) await this.upsertChunk(tx, organizationId, source, rows.slice(i, i + CHUNK), now);
        // 서비스에서 사라진(예: 결제 기록 정리) 줄은 지운다 — 읽기에 성공했을 때만
        await tx.$executeRaw`
          DELETE FROM revenue_entries
          WHERE "organizationId" = ${organizationId}::uuid AND "source" = ${source}
            AND NOT ("externalId" = ANY(${rows.map((r) => r.external_id)}::text[]))`;
        await tx.revenueSourceSync.upsert({
          where: { organizationId_source: { organizationId, source } },
          create: { organizationId, source, lastRunAt: now, lastSuccessAt: now, lastError: null, rowCount: rows.length },
          update: { lastRunAt: now, lastSuccessAt: now, lastError: null, rowCount: rows.length },
        });
      }, { timeout: 60_000 });
      return { source, ok: true, rows: rows.length };
    } catch (e) {
      const error = redactError((e as Error).message ?? String(e));
      this.logger.warn(`총 매출 동기화 실패 ${source}: ${error}`);
      await this.prisma.revenueSourceSync.upsert({
        where: { organizationId_source: { organizationId, source } },
        create: { organizationId, source, lastRunAt: now, lastError: error },
        update: { lastRunAt: now, lastError: error },
      }).catch(() => undefined);
      return { source, ok: false, error };
    }
  }

  /**
   * 보내 주는 서비스(예: 247streams)의 결제 받기. 연동 토큰의 기본 출처가 그 서비스여야 한다 —
   * 다른 서비스 토큰으로는 이 매출을 넣거나 바꿀 수 없다. 같은 externalId 는 덮어쓴다(취소·환불 반영).
   */
  async ingest(token: { organizationId: string; defaultSource: string | null }, dto: RevenueIngestDto) {
    const def = pushSourceFor(token.defaultSource);
    if (!def) throw new ForbiddenException('이 연동 토큰은 매출을 보낼 수 없습니다. 토큰의 기본 출처를 서비스 이름(예: 247streams)으로 만드세요.');
    const rows = cleanFeedRows(dto.entries.map((e) => ({
      external_id: e.externalId,
      category: e.category,
      product: e.product ?? null,
      amount: toAmount(e.amount),
      refund_amount: toAmount(e.refundAmount ?? 0),
      status: e.status,
      paid_at: e.paidAt,
      canceled_at: e.canceledAt ?? null,
      payapp_mul_no: e.payappMulNo ?? null,
      updated_at: null,
    })));
    const now = new Date();
    const organizationId = token.organizationId;
    await this.prisma.$transaction(async (tx) => {
      if (rows.length) await this.upsertChunk(tx, organizationId, def.key, rows, now);
      const rowCount = await tx.revenueEntry.count({ where: { organizationId, source: def.key } });
      await tx.revenueSourceSync.upsert({
        where: { organizationId_source: { organizationId, source: def.key } },
        create: { organizationId, source: def.key, lastRunAt: now, lastSuccessAt: now, rowCount },
        update: { lastRunAt: now, lastSuccessAt: now, lastError: null, rowCount },
      });
    });
    return { source: def.label, received: dto.entries.length, saved: rows.length, skipped: dto.entries.length - rows.length };
  }

  private async upsertChunk(tx: Prisma.TransactionClient, organizationId: string, source: string, rows: FeedRow[], now: Date) {
    if (!rows.length) return;
    await tx.$executeRaw`
      INSERT INTO revenue_entries
        ("id", "organizationId", "source", "externalId", "category", "product", "amount", "refundAmount", "status",
         "paidAt", "canceledAt", "payappMulNo", "sourceUpdatedAt", "syncedAt")
      SELECT gen_random_uuid(), ${organizationId}::uuid, ${source}, x.eid, x.cat, x.prod, x.amt::numeric, x.ref::numeric, x.st,
             (x.pa::timestamptz AT TIME ZONE 'UTC'), (x.ca::timestamptz AT TIME ZONE 'UTC'), x.mul, (x.ua::timestamptz AT TIME ZONE 'UTC'), ${now}
      FROM unnest(
        ${rows.map((r) => r.external_id)}::text[], ${rows.map((r) => r.category)}::text[], ${rows.map((r) => r.product)}::text[],
        ${rows.map((r) => r.amount)}::text[], ${rows.map((r) => r.refund_amount ?? '0')}::text[], ${rows.map((r) => r.status)}::text[],
        ${rows.map((r) => r.paid_at)}::text[], ${rows.map((r) => r.canceled_at)}::text[], ${rows.map((r) => r.payapp_mul_no)}::text[],
        ${rows.map((r) => r.updated_at)}::text[]
      ) AS x(eid, cat, prod, amt, ref, st, pa, ca, mul, ua)
      ON CONFLICT ("organizationId", "source", "externalId") DO UPDATE SET
        "category" = EXCLUDED."category", "product" = EXCLUDED."product", "amount" = EXCLUDED."amount",
        "refundAmount" = EXCLUDED."refundAmount", "status" = EXCLUDED."status", "paidAt" = EXCLUDED."paidAt",
        "canceledAt" = EXCLUDED."canceledAt", "payappMulNo" = EXCLUDED."payappMulNo",
        "sourceUpdatedAt" = EXCLUDED."sourceUpdatedAt", "syncedAt" = EXCLUDED."syncedAt"`;
  }

  // ───────────── 조회 ─────────────

  private range(q: { from?: string; to?: string }) {
    const today = kstTodayYmd();
    const to = q.to ?? today;
    const from = q.from ?? `${to.slice(0, 7)}-01`;
    if (Number.isNaN(kstStart(from).getTime()) || Number.isNaN(kstStart(to).getTime())) throw new BadRequestException('날짜가 올바르지 않습니다.');
    if (from > to) throw new BadRequestException('시작일이 종료일보다 늦습니다.');
    if (daysBetween(from, to) > 3700) throw new BadRequestException('기간은 10년 이내로 선택하세요.');
    return { from, to, start: kstStart(from), end: kstStart(addDays(to, 1)) };
  }

  async summary(auth: AuthContext, q: RevenueQueryDto) {
    const org = auth.organizationId;
    const { from, to, start, end } = this.range(q);
    const days = daysBetween(from, to);
    const granularity = q.granularity ?? (days > 92 ? 'month' : 'day');
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(days - 1));
    const fmt = granularity === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
    const kst = Prisma.sql`(("paidAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Seoul')`;
    const inRange = Prisma.sql`"organizationId" = ${org}::uuid AND "paidAt" >= ${start} AND "paidAt" < ${end}`;

    type Agg = { gross: string; refunds: string; net: string; count: number };
    const aggCols = Prisma.sql`
      coalesce(sum("amount"), 0)::numeric(18,2)::text AS gross,
      coalesce(sum("refundAmount"), 0)::numeric(18,2)::text AS refunds,
      coalesce(sum("amount" - "refundAmount"), 0)::numeric(18,2)::text AS net,
      count(*)::int AS count`;

    const [bySource, byCategory, series, products, prev, syncs] = await Promise.all([
      this.prisma.$queryRaw<(Agg & { source: string })[]>`
        SELECT "source", ${aggCols} FROM revenue_entries WHERE ${inRange} GROUP BY 1`,
      this.prisma.$queryRaw<(Agg & { source: string; category: string })[]>`
        SELECT "source", "category", ${aggCols} FROM revenue_entries WHERE ${inRange} GROUP BY 1, 2 ORDER BY sum("amount" - "refundAmount") DESC`,
      this.prisma.$queryRaw<{ period: string; source: string; net: string }[]>`
        SELECT to_char(${kst}, ${fmt}) AS period, "source", coalesce(sum("amount" - "refundAmount"), 0)::numeric(18,2)::text AS net
        FROM revenue_entries WHERE ${inRange} GROUP BY 1, 2 ORDER BY 1`,
      this.prisma.$queryRaw<(Agg & { source: string; category: string; product: string | null })[]>`
        SELECT "source", "category", "product", ${aggCols} FROM revenue_entries WHERE ${inRange}
        GROUP BY 1, 2, 3 ORDER BY sum("amount" - "refundAmount") DESC LIMIT 30`,
      this.prisma.$queryRaw<Agg[]>`
        SELECT ${aggCols} FROM revenue_entries
        WHERE "organizationId" = ${org}::uuid AND "paidAt" >= ${kstStart(prevFrom)} AND "paidAt" < ${kstStart(from)}`,
      this.prisma.revenueSourceSync.findMany({ where: { organizationId: org } }),
    ]);

    const feeds = configuredRevenueFeeds();
    const zero: Agg = { gross: '0.00', refunds: '0.00', net: '0.00', count: 0 };
    const known = new Set<string>(REVENUE_SOURCES.map((s) => s.key));
    const keys = [...REVENUE_SOURCES.map((s) => s.key as string), ...bySource.map((r) => r.source).filter((k) => !known.has(k))];
    const sources = keys.map((key) => {
      const agg = bySource.find((r) => r.source === key);
      const sync = syncs.find((s) => s.source === key);
      return {
        key,
        label: label(key),
        // 읽어 오는 서비스는 접속 주소가, 보내 주는 서비스는 한 번이라도 받은 기록이 있으면 연결된 것
        configured: !!feeds[key] || (!!REVENUE_SOURCES.find((s) => s.key === key)?.pushName && !!sync?.lastSuccessAt),
        mode: REVENUE_SOURCES.find((s) => s.key === key)?.pushName ? 'push' : 'pull',
        lastRunAt: sync?.lastRunAt ?? null,
        lastSuccessAt: sync?.lastSuccessAt ?? null,
        lastError: sync?.lastError ?? null,
        ...(agg ? { gross: agg.gross, refunds: agg.refunds, net: agg.net, count: agg.count } : zero),
      };
    });

    const sum = (f: 'gross' | 'refunds' | 'net') => bySource.reduce((acc, r) => acc + toCents(r[f]), 0n);
    const totals = { gross: fromCents(sum('gross')), refunds: fromCents(sum('refunds')), net: fromCents(sum('net')), count: bySource.reduce((a, r) => a + r.count, 0) };

    // 기간 칸을 빠짐없이 채운다 (매출 없는 날·달도 0 으로)
    const periods: string[] = [];
    if (granularity === 'month') {
      for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) periods.push(m);
    } else {
      for (let d = from; d <= to; d = addDays(d, 1)) periods.push(d);
    }
    const seriesOut = periods.map((period) => {
      const values: Record<string, string> = {};
      let total = 0n;
      for (const r of series.filter((s) => s.period === period)) {
        values[r.source] = r.net;
        total += toCents(r.net);
      }
      return { period, values, total: fromCents(total) };
    });

    return {
      range: { from, to },
      previousRange: { from: prevFrom, to: prevTo },
      granularity,
      totals,
      previous: prev[0] ?? zero,
      sources,
      categories: byCategory.map((c) => ({ ...c, sourceLabel: label(c.source) })),
      series: seriesOut,
      products: products.map((p) => ({ ...p, sourceLabel: label(p.source) })),
    };
  }

  async entries(auth: AuthContext, q: RevenueEntriesQueryDto) {
    const { start, end } = this.range(q);
    const page = q.page ?? 1;
    const pageSize = Math.min(q.pageSize ?? 50, 100);
    const where: Prisma.RevenueEntryWhereInput = {
      organizationId: auth.organizationId,
      paidAt: { gte: start, lt: end },
      ...(q.source ? { source: q.source } : {}),
      ...(q.category ? { category: q.category } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.revenueEntry.findMany({
        where,
        orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, source: true, category: true, product: true, amount: true, refundAmount: true, status: true, paidAt: true, canceledAt: true, payappMulNo: true },
      }),
      this.prisma.revenueEntry.count({ where }),
    ]);
    return paginated(
      items.map((e) => ({ ...e, sourceLabel: label(e.source), amount: e.amount.toFixed(2), refundAmount: e.refundAmount.toFixed(2) })),
      total,
      page,
      pageSize,
    );
  }
}

/** 금액(숫자 또는 숫자 문자열) → 소수 둘째 자리 문자열. 이상한 값은 cleanFeedRows 가 버리도록 그대로 둔다 */
function toAmount(v: number | string): string {
  if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : 'NaN';
  return String(v).trim();
}

function toCents(v: string): bigint {
  const neg = v.startsWith('-');
  const [w, f = ''] = v.replace('-', '').split('.');
  const c = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  return neg ? -c : c;
}
function fromCents(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
function nextMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
