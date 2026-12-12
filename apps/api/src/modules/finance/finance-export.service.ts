import { Injectable } from '@nestjs/common';
import { Workbook, type Worksheet } from 'exceljs';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { BudgetsService } from './budgets.service';
import { TransactionQueryDto } from './dto/finance.dto';
import { fromMinor, minorOf, rate } from './finance.repository';
import { TransactionsService } from './transactions.service';

const BUDGET_STATUS = { DRAFT: '작성 중', PENDING_APPROVAL: '승인 대기', APPROVED: '승인', CLOSED: '마감' } as const;
const TX_TYPE = { REVENUE: '수입', EXPENSE: '지출' } as const;
const TX_STATUS = { DRAFT: '작성 중', PENDING: '승인 대기', APPROVED: '승인', REJECTED: '반려' } as const;
const MONEY_FMT = '#,##0.##';
const PCT_FMT = '0.0"%"';

/** 금액 문자열("1234.50") → 엑셀 숫자 셀 */
const num = (v: string | null | undefined) => (v == null ? 0 : Number(v));

type ExportedTx = Awaited<ReturnType<TransactionsService['exportRows']>>[number];
type ReportBudget = Awaited<ReturnType<BudgetsService['report']>>[number];

export interface XlsxFile { filename: string; buffer: Buffer }

/**
 * 재무 엑셀(XLSX) 내보내기.
 * 숫자는 예산 목록·상세·재무 대시보드와 같은 집계(BudgetsService.serialize + FinanceRepository.executedByLine)를 쓴다:
 * 집행액(실적) = 승인된 지출 거래의 예산 항목 배분액 합계, 잔액 = 승인액 − 집행액, 집행률 = 집행액 ÷ 승인액.
 */
@Injectable()
export class FinanceExportService {
  constructor(
    private readonly budgets: BudgetsService,
    private readonly txs: TransactionsService,
    private readonly audit: AuditService,
  ) {}

  private header(ws: Worksheet, columns: { header: string; key: string; width: number; money?: boolean; pct?: boolean }[]) {
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.money ? { numFmt: MONEY_FMT } : c.pct ? { numFmt: PCT_FMT } : {} }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  private txColumns() {
    return [
      { header: '거래일', key: 'txDate', width: 12 },
      { header: '구분', key: 'type', width: 8 },
      { header: '상태', key: 'status', width: 10 },
      { header: '사업 구분', key: 'businessUnit', width: 16 },
      { header: '프로젝트', key: 'project', width: 20 },
      { header: '부서', key: 'department', width: 14 },
      { header: '거래처', key: 'counterparty', width: 18 },
      { header: '적요', key: 'description', width: 32 },
      { header: '공급가액', key: 'supply', width: 14, money: true },
      { header: '부가세', key: 'vat', width: 12, money: true },
      { header: '합계', key: 'total', width: 14, money: true },
      { header: '예산 배분', key: 'allocations', width: 36 },
      { header: '등록자', key: 'createdBy', width: 10 },
      { header: '승인자', key: 'approvedBy', width: 10 },
      { header: '승인일시', key: 'approvedAt', width: 18 },
    ];
  }

  private txRow(t: ExportedTx) {
    return {
      txDate: t.txDate.toISOString().slice(0, 10),
      type: TX_TYPE[t.type],
      status: TX_STATUS[t.status],
      businessUnit: t.businessUnit?.name ?? '',
      project: t.project?.name ?? '',
      department: t.department?.name ?? '',
      counterparty: t.counterparty ?? t.client?.name ?? '',
      description: t.description,
      supply: num(t.supplyAmount),
      vat: num(t.vatAmount),
      total: num(t.totalAmount),
      allocations: t.allocations.map((a) => `${a.budgetLine.budget.name}/${a.budgetLine.category} ${a.amount}`).join('; '),
      createdBy: t.createdBy?.name ?? '',
      approvedBy: t.approvedBy?.name ?? '',
      approvedAt: t.approvedAt ? new Date(t.approvedAt.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '',
    };
  }

  private async toFile(wb: Workbook, filename: string): Promise<XlsxFile> {
    const ab = await wb.xlsx.writeBuffer();
    return { filename, buffer: Buffer.from(ab as ArrayBuffer) };
  }

  /** 예산 대비 실적: 1) 예산별 요약 2) 예산 항목별 3) 기간(회계연도) 거래 */
  async budgetVsActual(auth: AuthContext, f: { fiscalYear: number; businessUnitId?: string; departmentId?: string }): Promise<XlsxFile> {
    const budgets = await this.budgets.report(auth, f);
    const txs = await this.txs.exportRows(auth, {
      from: `${f.fiscalYear}-01-01`,
      to: `${f.fiscalYear}-12-31`,
      businessUnitId: f.businessUnitId,
      departmentId: f.departmentId,
      sort: 'txDate',
      order: 'asc',
    } as TransactionQueryDto);

    const wb = new Workbook();
    wb.creator = 'OOGAM';
    wb.created = new Date();

    // 1) 예산별 요약
    const s1 = wb.addWorksheet('예산 요약');
    this.header(s1, [
      { header: '예산', key: 'name', width: 28 },
      { header: '기간', key: 'period', width: 12 },
      { header: '상태', key: 'status', width: 10 },
      { header: '사업 구분', key: 'businessUnit', width: 16 },
      { header: '부서', key: 'department', width: 14 },
      { header: '프로젝트', key: 'project', width: 20 },
      { header: '편성액', key: 'planned', width: 15, money: true },
      { header: '승인액', key: 'approved', width: 15, money: true },
      { header: '집행액(실적)', key: 'executed', width: 15, money: true },
      { header: '잔액', key: 'remaining', width: 15, money: true },
      { header: '집행률(%)', key: 'rate', width: 10, pct: true },
    ]);
    const periodLabel = (b: ReportBudget) => (b.period === 'QUARTERLY' ? `${b.fiscalYear} ${b.quarter}분기` : `${b.fiscalYear} 연간`);
    for (const b of budgets) {
      s1.addRow({
        name: b.name,
        period: periodLabel(b),
        status: BUDGET_STATUS[b.status],
        businessUnit: b.businessUnit?.name ?? '',
        department: b.department?.name ?? '',
        project: (b as { project?: { name: string } | null }).project?.name ?? '',
        planned: num(b.plannedAmount),
        approved: num(b.approvedAmount),
        executed: num(b.executedAmount),
        remaining: num(b.remainingAmount),
        rate: b.executionRate,
      });
    }
    const total = (rows: ReportBudget[]) => {
      const planned = rows.reduce((a, b) => a + minorOf(b.plannedAmount), 0n);
      const approved = rows.reduce((a, b) => a + minorOf(b.approvedAmount), 0n);
      const executed = rows.reduce((a, b) => a + minorOf(b.executedAmount), 0n);
      return { planned, approved, executed };
    };
    const addTotal = (label: string, t: ReturnType<typeof total>) => {
      const r = s1.addRow({
        name: label,
        planned: num(fromMinor(t.planned)),
        approved: num(fromMinor(t.approved)),
        executed: num(fromMinor(t.executed)),
        remaining: num(fromMinor(t.approved - t.executed)),
        rate: rate(t.executed, t.approved),
      });
      r.font = { bold: true };
    };
    s1.addRow({});
    addTotal('합계 (전체)', total(budgets));
    // 재무 대시보드 예산 집행률과 같은 기준 (승인·마감 예산)
    addTotal('합계 (승인·마감 예산, 대시보드 기준)', total(budgets.filter((b) => b.status === 'APPROVED' || b.status === 'CLOSED')));
    s1.addRow({});
    s1.addRow({ name: `회계연도 ${f.fiscalYear} · 집행액 = 승인된 지출 거래의 예산 배분액 합계 · 잔액 = 승인액 − 집행액 · 집행률 = 집행액 ÷ 승인액` });

    // 2) 예산 항목별
    const s2 = wb.addWorksheet('예산 항목');
    this.header(s2, [
      { header: '예산', key: 'budget', width: 28 },
      { header: '상태', key: 'status', width: 10 },
      { header: '항목', key: 'category', width: 18 },
      { header: '설명', key: 'description', width: 28 },
      { header: '편성액', key: 'planned', width: 15, money: true },
      { header: '승인액', key: 'approved', width: 15, money: true },
      { header: '집행액(실적)', key: 'executed', width: 15, money: true },
      { header: '잔액', key: 'remaining', width: 15, money: true },
      { header: '집행률(%)', key: 'rate', width: 10, pct: true },
    ]);
    for (const b of budgets) {
      for (const l of b.lines) {
        s2.addRow({
          budget: b.name,
          status: BUDGET_STATUS[b.status],
          category: l.category,
          description: l.description ?? '',
          planned: num(l.plannedAmount),
          approved: num(l.approvedAmount),
          executed: num(l.executedAmount),
          remaining: num(l.remainingAmount),
          rate: l.executionRate,
        });
      }
    }

    // 3) 기간 거래
    const s3 = wb.addWorksheet('거래 내역');
    this.header(s3, this.txColumns());
    for (const t of txs) s3.addRow(this.txRow(t));

    await this.audit.forUser(auth, 'finance.budget_report.exported', {
      metadata: { fiscalYear: f.fiscalYear, businessUnitId: f.businessUnitId ?? null, departmentId: f.departmentId ?? null, budgets: budgets.length, transactions: txs.length },
    });
    return this.toFile(wb, `budget-vs-actual-${f.fiscalYear}.xlsx`);
  }

  /** 거래 내역 XLSX (회계 담당 전달용). 목록과 같은 필터 */
  async transactions(auth: AuthContext, q: TransactionQueryDto): Promise<XlsxFile> {
    const txs = await this.txs.exportRows(auth, { ...q, sort: q.sort ?? 'txDate', order: q.sort ? q.order : 'asc' } as TransactionQueryDto);
    const wb = new Workbook();
    wb.creator = 'OOGAM';
    wb.created = new Date();
    const ws = wb.addWorksheet('거래 내역');
    this.header(ws, this.txColumns());
    for (const t of txs) ws.addRow(this.txRow(t));

    // 구분·상태별 합계
    const sum = wb.addWorksheet('요약');
    this.header(sum, [
      { header: '구분', key: 'type', width: 10 },
      { header: '상태', key: 'status', width: 12 },
      { header: '건수', key: 'count', width: 8 },
      { header: '공급가액', key: 'supply', width: 15, money: true },
      { header: '부가세', key: 'vat', width: 13, money: true },
      { header: '합계', key: 'total', width: 15, money: true },
    ]);
    const groups = new Map<string, { type: string; status: string; count: number; supply: bigint; vat: bigint; total: bigint }>();
    for (const t of txs) {
      const k = `${t.type}:${t.status}`;
      const g = groups.get(k) ?? { type: TX_TYPE[t.type], status: TX_STATUS[t.status], count: 0, supply: 0n, vat: 0n, total: 0n };
      g.count += 1;
      g.supply += minorOf(t.supplyAmount);
      g.vat += minorOf(t.vatAmount);
      g.total += minorOf(t.totalAmount);
      groups.set(k, g);
    }
    for (const g of [...groups.values()].sort((a, b) => a.type.localeCompare(b.type) || a.status.localeCompare(b.status))) {
      sum.addRow({ ...g, supply: num(fromMinor(g.supply)), vat: num(fromMinor(g.vat)), total: num(fromMinor(g.total)) });
    }
    sum.addRow({});
    sum.addRow({ type: `기간 ${q.from ?? '처음'} ~ ${q.to ?? '현재'} · 금액은 부가세 포함 합계 기준 · 상태 무관` });

    await this.audit.forUser(auth, 'finance.transaction.exported', { metadata: { format: 'xlsx', count: txs.length, from: q.from ?? null, to: q.to ?? null } });
    const range = [q.from, q.to].filter(Boolean).join('_') || new Date().toISOString().slice(0, 10);
    return this.toFile(wb, `transactions-${range}.xlsx`);
  }
}
