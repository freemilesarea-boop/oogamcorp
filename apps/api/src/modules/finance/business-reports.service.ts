import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  compareRange, kstTodayYmd, monthsInRange, overlapDays, parseYmd, presetRange, rangeDays, rangeLabel,
  type CompareMode, type DateRange, type ReportPreset,
} from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { BusinessReportQueryDto } from './dto/business-report.dto';
import { fromMinor, minorOf } from './finance.repository';

/** 조회 기간 최대 길이 (일) — 약 3년 */
const MAX_RANGE_DAYS = 1100;
/** 거래처 전체 표 최대 행 수 */
const MAX_CLIENT_ROWS = 1000;

export interface ReportScope {
  organizationId: string;
  range: DateRange;
  businessUnitId?: string;
}

export interface ResolvedReportQuery {
  preset: ReportPreset;
  range: DateRange;
  compareMode: CompareMode;
  compare: DateRange | null;
  businessUnitId?: string;
  top: number;
}

/** 증감률(%) 소수 첫째 자리. 이전 값이 0 이면 null */
export function changeRate(cur: bigint, prev: bigint): number | null {
  if (prev === 0n) return null;
  const abs = prev < 0n ? -prev : prev;
  return Number(((cur - prev) * 1000n) / abs) / 10;
}

/** a × num ÷ den, 최소 단위에서 반올림(0.5 올림) — 음수 없음 전제 */
export function prorate(a: bigint, num: number, den: number): bigint {
  if (den <= 0) return 0n;
  const n = BigInt(num);
  const d = BigInt(den);
  return (a * n * 2n + d) / (2n * d);
}

const BUDGET_STATUSES = ['APPROVED', 'CLOSED'] as const;

/** 예산의 적용 기간 (연간: 1/1~12/31, 분기: 해당 분기) */
function budgetRange(b: { fiscalYear: number; period: 'ANNUAL' | 'QUARTERLY'; quarter: number | null }): DateRange {
  if (b.period === 'QUARTERLY' && b.quarter) {
    const sm = (b.quarter - 1) * 3 + 1;
    const em = sm + 2;
    const last = new Date(Date.UTC(b.fiscalYear, em, 0)).getUTCDate();
    return { from: `${b.fiscalYear}-${String(sm).padStart(2, '0')}-01`, to: `${b.fiscalYear}-${String(em).padStart(2, '0')}-${last}` };
  }
  return { from: `${b.fiscalYear}-01-01`, to: `${b.fiscalYear}-12-31` };
}

/**
 * 경영 리포트 집계 (월별 손익 · 예산 대비 실적 · 거래처별 실적 · 인건비).
 * 모든 합계는 DB(groupBy / 매개변수화된 $queryRaw)에서 계산하고, 응용 계층에서는 최소 단위(BigInt)로만 더한다.
 * 수입·지출 실적은 재무 대시보드와 같은 기준: 승인(APPROVED) 거래, 부가세 포함 합계(totalAmount).
 * 권한 가림: 계약 금액은 crm.contracts.amount, 인건비는 payroll.manage 가 있을 때만 포함한다.
 */
@Injectable()
export class BusinessReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 조회 조건 → 기간·비교 기간 */
  resolve(q: BusinessReportQueryDto, now = new Date()): ResolvedReportQuery {
    let preset: ReportPreset = q.preset ?? 'this_month';
    let range: DateRange;
    if (q.from || q.to) {
      if (!q.from || !q.to) throw new BadRequestException('사용자 지정 기간은 시작일과 종료일을 모두 입력하세요.');
      const f = parseYmd(q.from);
      const t = parseYmd(q.to);
      if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || q.from !== f.toISOString().slice(0, 10) || q.to !== t.toISOString().slice(0, 10)) {
        throw new BadRequestException('올바른 날짜가 아닙니다.');
      }
      if (f > t) throw new BadRequestException('시작일은 종료일보다 늦을 수 없습니다.');
      range = { from: q.from, to: q.to };
      preset = 'custom';
    } else {
      range = presetRange(preset, kstTodayYmd(now));
    }
    if (rangeDays(range) > MAX_RANGE_DAYS) throw new BadRequestException('조회 기간은 최대 3년입니다.');
    const compareMode = q.compare ?? 'previous';
    return { preset, range, compareMode, compare: compareRange(range, compareMode), businessUnitId: q.businessUnitId, top: q.top ?? 10 };
  }

  private txWhere(s: ReportScope, extra: Prisma.FinancialTransactionWhereInput = {}): Prisma.FinancialTransactionWhereInput {
    return {
      organizationId: s.organizationId,
      deletedAt: null,
      status: 'APPROVED',
      txDate: { gte: parseYmd(s.range.from), lte: parseYmd(s.range.to) },
      ...(s.businessUnitId ? { businessUnitId: s.businessUnitId } : {}),
      ...extra,
    };
  }

  // ───────────────────────── 손익 ─────────────────────────

  /** 기간 수입·지출 합계 (최소 단위) */
  async totals(s: ReportScope): Promise<{ revenue: bigint; expense: bigint; count: number }> {
    const rows = await this.prisma.financialTransaction.groupBy({
      by: ['type'],
      where: this.txWhere(s),
      _sum: { totalAmount: true },
      _count: { _all: true },
    });
    let revenue = 0n;
    let expense = 0n;
    let count = 0;
    for (const r of rows) {
      if (r.type === 'REVENUE') revenue += minorOf(r._sum.totalAmount);
      else expense += minorOf(r._sum.totalAmount);
      count += r._count._all;
    }
    return { revenue, expense, count };
  }

  /** 월별 수입·지출 (기간에 걸친 모든 달, 거래 없는 달은 0) */
  async monthly(s: ReportScope): Promise<{ month: string; revenue: bigint; expense: bigint }[]> {
    const bu = s.businessUnitId ? Prisma.sql`AND t."businessUnitId" = ${s.businessUnitId}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ ym: string; type: string; total: Prisma.Decimal | string | null }[]>`
      SELECT to_char(date_trunc('month', t."txDate"), 'YYYY-MM') AS ym, t."type"::text AS type, SUM(t."totalAmount") AS total
      FROM financial_transactions t
      WHERE t."organizationId" = ${s.organizationId}::uuid
        AND t."deletedAt" IS NULL
        AND t."status" = 'APPROVED'
        AND t."txDate" >= ${s.range.from}::date
        AND t."txDate" <= ${s.range.to}::date
        ${bu}
      GROUP BY 1, 2`;
    const months = monthsInRange(s.range).map((month) => ({ month, revenue: 0n, expense: 0n }));
    const idx = new Map(months.map((m, i) => [m.month, i]));
    for (const r of rows) {
      const slot = months[idx.get(r.ym) ?? -1];
      if (!slot) continue;
      const v = minorOf(r.total == null ? null : String(r.total));
      if (r.type === 'REVENUE') slot.revenue += v;
      else slot.expense += v;
    }
    return months;
  }

  /** 사업부(사업 구분)별 수입·지출 */
  async byBusinessUnit(s: ReportScope) {
    const [rows, units] = await Promise.all([
      this.prisma.financialTransaction.groupBy({ by: ['businessUnitId', 'type'], where: this.txWhere(s), _sum: { totalAmount: true } }),
      this.prisma.businessUnit.findMany({ where: { organizationId: s.organizationId }, select: { id: true, name: true, code: true } }),
    ]);
    const map = new Map<string | null, { revenue: bigint; expense: bigint }>();
    for (const r of rows) {
      const cur = map.get(r.businessUnitId) ?? { revenue: 0n, expense: 0n };
      if (r.type === 'REVENUE') cur.revenue += minorOf(r._sum.totalAmount);
      else cur.expense += minorOf(r._sum.totalAmount);
      map.set(r.businessUnitId, cur);
    }
    const names = new Map(units.map((u) => [u.id, u]));
    return [...map.entries()]
      .map(([id, v]) => ({ id, name: id ? names.get(id)?.name ?? '(삭제된 사업 구분)' : '미지정', code: id ? names.get(id)?.code ?? null : null, ...v }))
      .sort((a, b) => (b.revenue > a.revenue ? 1 : b.revenue < a.revenue ? -1 : a.name.localeCompare(b.name)));
  }

  // ───────────────────────── 예산 대비 실적 ─────────────────────────

  /**
   * 예산 항목별 예산 대비 실적.
   * - 대상: 기간과 겹치는 승인·마감 예산 (연간=회계연도 전체, 분기=해당 분기)
   * - 기간 예산 = 승인액 × (겹치는 일수 ÷ 예산 기간 일수) — 한 달만 조회해도 연간 예산과 비교가 맞도록 일할 안분
   * - 실적 = 기간 안에 승인된 지출 거래의 예산 항목 배분액 합계
   * - 차이 = 실적 − 기간 예산, 차이율 = 차이 ÷ 기간 예산, 초과 = 실적 > 기간 예산
   */
  async budgetVsActual(s: ReportScope) {
    const fromYear = parseYmd(s.range.from).getUTCFullYear();
    const toYear = parseYmd(s.range.to).getUTCFullYear();
    const budgets = await this.prisma.budget.findMany({
      where: {
        organizationId: s.organizationId,
        deletedAt: null,
        status: { in: [...BUDGET_STATUSES] },
        fiscalYear: { gte: fromYear, lte: toYear },
        ...(s.businessUnitId ? { businessUnitId: s.businessUnitId } : {}),
      },
      orderBy: [{ fiscalYear: 'asc' }, { name: 'asc' }],
      select: {
        id: true, name: true, fiscalYear: true, period: true, quarter: true, status: true, approvedAmount: true,
        businessUnit: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        lines: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, category: true, approvedAmount: true } },
      },
    });
    const scoped = budgets
      .map((b) => {
        const br = budgetRange(b);
        return { b, overlap: overlapDays(br, s.range), days: rangeDays(br) };
      })
      .filter((x) => x.overlap > 0);
    const lineIds = scoped.flatMap((x) => x.b.lines.map((l) => l.id));
    const actual = new Map<string, bigint>();
    if (lineIds.length) {
      const rows = await this.prisma.transactionAllocation.groupBy({
        by: ['budgetLineId'],
        where: {
          budgetLineId: { in: lineIds },
          transaction: {
            organizationId: s.organizationId, status: 'APPROVED', type: 'EXPENSE', deletedAt: null,
            txDate: { gte: parseYmd(s.range.from), lte: parseYmd(s.range.to) },
          },
        },
        _sum: { amount: true },
      });
      for (const r of rows) actual.set(r.budgetLineId, minorOf(r._sum.amount));
    }
    const lines: {
      budgetId: string; budgetName: string; fiscalYear: number; period: string; quarter: number | null; businessUnit: string | null; department: string | null;
      category: string; approved: bigint; periodBudget: bigint; actual: bigint;
    }[] = [];
    for (const { b, overlap, days } of scoped) {
      for (const l of b.lines) {
        const approved = minorOf(l.approvedAmount);
        lines.push({
          budgetId: b.id,
          budgetName: b.name,
          fiscalYear: b.fiscalYear,
          period: b.period,
          quarter: b.quarter,
          businessUnit: b.businessUnit?.name ?? null,
          department: b.department?.name ?? null,
          category: l.category,
          approved,
          periodBudget: prorate(approved, overlap, days),
          actual: actual.get(l.id) ?? 0n,
        });
      }
    }
    return lines;
  }

  // ───────────────────────── 거래처별 실적 ─────────────────────────

  /**
   * 거래처별 수입·지출(기간, 승인 거래) + 계약 건수·진행 중 계약 금액.
   * 기간에 거래가 있거나 진행 중 계약이 있는 거래처만. 수입 많은 순.
   */
  async byClient(s: ReportScope, opts: { includeContractAmount: boolean }) {
    const contractWhere: Prisma.ContractWhereInput = {
      organizationId: s.organizationId,
      deletedAt: null,
      client: { deletedAt: null },
      ...(s.businessUnitId ? { businessUnitId: s.businessUnitId } : {}),
    };
    const [txRows, unassigned, contractCounts, activeRows] = await Promise.all([
      this.prisma.financialTransaction.groupBy({
        by: ['clientId', 'type'],
        where: this.txWhere(s, { clientId: { not: null } }),
        _sum: { totalAmount: true },
        _count: { _all: true },
      }),
      this.prisma.financialTransaction.groupBy({ by: ['type'], where: this.txWhere(s, { clientId: null }), _sum: { totalAmount: true } }),
      this.prisma.contract.groupBy({ by: ['clientId'], where: contractWhere, _count: { _all: true } }),
      this.prisma.contract.groupBy({ by: ['clientId'], where: { ...contractWhere, status: 'ACTIVE' }, _count: { _all: true }, _sum: { amount: true } }),
    ]);
    type Row = { revenue: bigint; expense: bigint; txCount: number; contractCount: number; activeContractCount: number; activeContractAmount: bigint };
    const map = new Map<string, Row>();
    const get = (id: string) => {
      let r = map.get(id);
      if (!r) {
        r = { revenue: 0n, expense: 0n, txCount: 0, contractCount: 0, activeContractCount: 0, activeContractAmount: 0n };
        map.set(id, r);
      }
      return r;
    };
    for (const t of txRows) {
      const r = get(t.clientId!);
      if (t.type === 'REVENUE') r.revenue += minorOf(t._sum.totalAmount);
      else r.expense += minorOf(t._sum.totalAmount);
      r.txCount += t._count._all;
    }
    for (const a of activeRows) {
      const r = get(a.clientId);
      r.activeContractCount = a._count._all;
      r.activeContractAmount = minorOf(a._sum.amount);
    }
    const counts = new Map(contractCounts.map((c) => [c.clientId, c._count._all]));
    for (const [id, r] of map) r.contractCount = counts.get(id) ?? 0;

    const clients = map.size
      ? await this.prisma.client.findMany({ where: { id: { in: [...map.keys()] }, organizationId: s.organizationId }, select: { id: true, name: true, kind: true, deletedAt: true } })
      : [];
    const names = new Map(clients.map((c) => [c.id, c]));
    const rows = [...map.entries()]
      .map(([id, r]) => ({
        id,
        name: names.get(id)?.name ?? '(삭제된 거래처)',
        kind: names.get(id)?.kind ?? null,
        ...r,
        net: r.revenue - r.expense,
        activeContractAmount: opts.includeContractAmount ? r.activeContractAmount : null,
      }))
      .sort((a, b) => (b.revenue > a.revenue ? 1 : b.revenue < a.revenue ? -1 : b.expense > a.expense ? 1 : b.expense < a.expense ? -1 : a.name.localeCompare(b.name)))
      .slice(0, MAX_CLIENT_ROWS);
    let uRevenue = 0n;
    let uExpense = 0n;
    for (const u of unassigned) {
      if (u.type === 'REVENUE') uRevenue += minorOf(u._sum.totalAmount);
      else uExpense += minorOf(u._sum.totalAmount);
    }
    return { rows, unassigned: { revenue: uRevenue, expense: uExpense }, truncated: map.size > MAX_CLIENT_ROWS };
  }

  // ───────────────────────── 인건비 ─────────────────────────

  /** 발행(PUBLISHED)된 급여명세서 묶음의 월별 합계 (귀속 월 기준). 사업부 구분 없음 */
  async payroll(organizationId: string, range: DateRange) {
    const months = monthsInRange(range);
    const runs = await this.prisma.payrollRun.findMany({
      where: { organizationId, status: 'PUBLISHED', month: { gte: months[0], lte: months[months.length - 1] } },
      select: { id: true, month: true, payDate: true },
    });
    const sums = runs.length
      ? await this.prisma.payslip.groupBy({
        by: ['runId'],
        where: { runId: { in: runs.map((r) => r.id) } },
        _sum: { grossPay: true, totalDeduction: true, netPay: true },
        _count: { _all: true },
      })
      : [];
    const byRun = new Map(sums.map((x) => [x.runId, x]));
    const runByMonth = new Map(runs.map((r) => [r.month, r]));
    return months.map((month) => {
      const run = runByMonth.get(month);
      const x = run ? byRun.get(run.id) : undefined;
      return {
        month,
        published: !!run,
        payDate: run ? run.payDate.toISOString().slice(0, 10) : null,
        headcount: x?._count._all ?? 0,
        gross: minorOf(x?._sum.grossPay),
        deduction: minorOf(x?._sum.totalDeduction),
        net: minorOf(x?._sum.netPay),
      };
    });
  }

  // ───────────────────────── 전체 리포트 ─────────────────────────

  /** 화면·엑셀 공용 리포트 (금액은 최소 단위 BigInt — 직렬화는 present) */
  async build(auth: AuthContext, q: BusinessReportQueryDto, now = new Date()) {
    const r = this.resolve(q, now);
    const org = auth.organizationId;
    if (r.businessUnitId && !(await this.prisma.businessUnit.count({ where: { id: r.businessUnitId, organizationId: org } }))) {
      throw new BadRequestException('사업 구분을 찾을 수 없습니다.');
    }
    const canPayroll = auth.permissions.has('payroll.manage');
    const canContractAmount = auth.permissions.has('crm.contracts.amount');
    const cur: ReportScope = { organizationId: org, range: r.range, businessUnitId: r.businessUnitId };
    const prev: ReportScope | null = r.compare ? { ...cur, range: r.compare } : null;

    const [totals, monthly, units, budget, clients, payroll, prevTotals, prevMonthly, prevPayroll, unit] = await Promise.all([
      this.totals(cur),
      this.monthly(cur),
      this.byBusinessUnit(cur),
      this.budgetVsActual(cur),
      this.byClient(cur, { includeContractAmount: canContractAmount }),
      canPayroll ? this.payroll(org, r.range) : Promise.resolve(null),
      prev ? this.totals(prev) : Promise.resolve(null),
      prev ? this.monthly(prev) : Promise.resolve(null),
      prev && canPayroll ? this.payroll(org, prev.range) : Promise.resolve(null),
      r.businessUnitId ? this.prisma.businessUnit.findFirst({ where: { id: r.businessUnitId }, select: { id: true, name: true, code: true } }) : Promise.resolve(null),
    ]);
    return { query: r, unit, totals, monthly, units, budget, clients, payroll, prevTotals, prevMonthly, prevPayroll, canPayroll, canContractAmount };
  }

  /** API 응답 (금액은 "1234.50" 문자열) */
  async report(auth: AuthContext, q: BusinessReportQueryDto) {
    return present(await this.build(auth, q));
  }
}

export type BuiltReport = Awaited<ReturnType<BusinessReportsService['build']>>;

const m = (v: bigint | null | undefined) => (v == null ? null : fromMinor(v));

/** 변동률(%) — 실적 대비 예산 차이율. 기간 예산이 0 이면 null */
export function varianceRate(actual: bigint, budget: bigint): number | null {
  if (budget === 0n) return null;
  return Number(((actual - budget) * 1000n) / budget) / 10;
}

export function payrollTotals(rows: { gross: bigint; deduction: bigint; net: bigint; headcount: number; published: boolean }[] | null) {
  if (!rows) return null;
  return rows.reduce(
    (a, r) => ({ gross: a.gross + r.gross, deduction: a.deduction + r.deduction, net: a.net + r.net, months: a.months + (r.published ? 1 : 0) }),
    { gross: 0n, deduction: 0n, net: 0n, months: 0 },
  );
}

export function present(b: BuiltReport) {
  const { query: q } = b;
  const net = b.totals.revenue - b.totals.expense;
  const prevNet = b.prevTotals ? b.prevTotals.revenue - b.prevTotals.expense : null;
  const budgetTotals = b.budget.reduce((a, l) => ({ approved: a.approved + l.approved, periodBudget: a.periodBudget + l.periodBudget, actual: a.actual + l.actual }), { approved: 0n, periodBudget: 0n, actual: 0n });
  const pay = payrollTotals(b.payroll);
  const prevPay = payrollTotals(b.prevPayroll);
  return {
    period: { preset: q.preset, from: q.range.from, to: q.range.to, label: rangeLabel(q.range) },
    compare: q.compare ? { mode: q.compareMode, from: q.compare.from, to: q.compare.to, label: rangeLabel(q.compare) } : null,
    businessUnit: b.unit,
    basis: '승인된 거래, 부가세 포함 합계 기준',
    permissions: { payroll: b.canPayroll, contractAmount: b.canContractAmount },
    summary: {
      revenue: fromMinor(b.totals.revenue),
      expense: fromMinor(b.totals.expense),
      net: fromMinor(net),
      transactionCount: b.totals.count,
      previous: b.prevTotals
        ? { revenue: fromMinor(b.prevTotals.revenue), expense: fromMinor(b.prevTotals.expense), net: fromMinor(prevNet!) }
        : null,
      change: b.prevTotals
        ? { revenue: changeRate(b.totals.revenue, b.prevTotals.revenue), expense: changeRate(b.totals.expense, b.prevTotals.expense), net: changeRate(net, prevNet!) }
        : null,
    },
    monthly: b.monthly.map((x, i) => {
      const p = b.prevMonthly?.[i];
      return {
        month: x.month,
        revenue: fromMinor(x.revenue),
        expense: fromMinor(x.expense),
        net: fromMinor(x.revenue - x.expense),
        previous: p ? { month: p.month, revenue: fromMinor(p.revenue), expense: fromMinor(p.expense), net: fromMinor(p.revenue - p.expense) } : null,
      };
    }),
    byBusinessUnit: b.units.map((u) => ({ id: u.id, name: u.name, code: u.code, revenue: fromMinor(u.revenue), expense: fromMinor(u.expense), net: fromMinor(u.revenue - u.expense) })),
    budget: {
      lines: b.budget.map((l) => ({
        budgetId: l.budgetId,
        budgetName: l.budgetName,
        fiscalYear: l.fiscalYear,
        period: l.period,
        quarter: l.quarter,
        businessUnit: l.businessUnit,
        department: l.department,
        category: l.category,
        approved: fromMinor(l.approved),
        periodBudget: fromMinor(l.periodBudget),
        actual: fromMinor(l.actual),
        variance: fromMinor(l.actual - l.periodBudget),
        varianceRate: varianceRate(l.actual, l.periodBudget),
        overBudget: l.actual > l.periodBudget,
      })),
      totals: {
        approved: fromMinor(budgetTotals.approved),
        periodBudget: fromMinor(budgetTotals.periodBudget),
        actual: fromMinor(budgetTotals.actual),
        variance: fromMinor(budgetTotals.actual - budgetTotals.periodBudget),
        varianceRate: varianceRate(budgetTotals.actual, budgetTotals.periodBudget),
        overBudgetCount: b.budget.filter((l) => l.actual > l.periodBudget).length,
      },
    },
    clients: {
      top: b.clients.rows.slice(0, q.top).map(presentClient),
      rows: b.clients.rows.map(presentClient),
      unassigned: { revenue: fromMinor(b.clients.unassigned.revenue), expense: fromMinor(b.clients.unassigned.expense) },
      truncated: b.clients.truncated,
    },
    payroll: b.payroll
      ? {
        months: b.payroll.map((p) => ({ month: p.month, published: p.published, payDate: p.payDate, headcount: p.headcount, gross: fromMinor(p.gross), deduction: fromMinor(p.deduction), net: fromMinor(p.net) })),
        totals: { gross: fromMinor(pay!.gross), deduction: fromMinor(pay!.deduction), net: fromMinor(pay!.net), publishedMonths: pay!.months },
        previous: prevPay ? { gross: fromMinor(prevPay.gross), deduction: fromMinor(prevPay.deduction), net: fromMinor(prevPay.net), publishedMonths: prevPay.months } : null,
        change: prevPay ? { gross: changeRate(pay!.gross, prevPay.gross) } : null,
      }
      : undefined,
  };
}

function presentClient(c: BuiltReport['clients']['rows'][number]) {
  return {
    id: c.id,
    name: c.name,
    kind: c.kind,
    revenue: fromMinor(c.revenue),
    expense: fromMinor(c.expense),
    net: fromMinor(c.net),
    transactionCount: c.txCount,
    contractCount: c.contractCount,
    activeContractCount: c.activeContractCount,
    ...(c.activeContractAmount == null ? {} : { activeContractAmount: m(c.activeContractAmount) }),
  };
}
