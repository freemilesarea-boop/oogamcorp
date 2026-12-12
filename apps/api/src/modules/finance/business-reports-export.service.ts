import { Injectable } from '@nestjs/common';
import { Workbook, type Worksheet } from 'exceljs';
import { COMPARE_MODE_LABELS } from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { BusinessReportsService, present } from './business-reports.service';
import type { BusinessReportQueryDto } from './dto/business-report.dto';
import type { XlsxFile } from './finance-export.service';

const MONEY_FMT = '#,##0';
const PCT_FMT = '0.0"%"';

/** 금액 문자열("1234.50") → 엑셀 숫자 셀 */
const num = (v: string | null | undefined) => (v == null ? null : Number(v));

type Col = { header: string; key: string; width: number; money?: boolean; pct?: boolean };

/**
 * 경영 리포트 XLSX (섹션마다 시트 하나). 화면과 같은 집계(BusinessReportsService)·같은 권한 가림을 쓴다:
 * 계약 금액 열은 crm.contracts.amount, 인건비 시트는 payroll.manage 가 있을 때만 만든다.
 */
@Injectable()
export class BusinessReportsExportService {
  constructor(
    private readonly reports: BusinessReportsService,
    private readonly audit: AuditService,
  ) {}

  private sheet(wb: Workbook, name: string, cols: Col[]): Worksheet {
    const ws = wb.addWorksheet(name);
    ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.money ? { numFmt: MONEY_FMT } : c.pct ? { numFmt: PCT_FMT } : {} }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return ws;
  }

  async export(auth: AuthContext, q: BusinessReportQueryDto): Promise<XlsxFile> {
    const r = present(await this.reports.build(auth, q));
    const wb = new Workbook();
    wb.creator = 'OOGAM';
    wb.created = new Date();
    const hasCompare = !!r.compare;

    // 1) 요약
    const s1 = this.sheet(wb, '요약', [
      { header: '항목', key: 'item', width: 22 },
      { header: '이번 기간', key: 'current', width: 18, money: true },
      { header: '비교 기간', key: 'previous', width: 18, money: true },
      { header: '증감률(%)', key: 'change', width: 12, pct: true },
    ]);
    const sm = r.summary;
    s1.addRow({ item: '수입', current: num(sm.revenue), previous: num(sm.previous?.revenue), change: sm.change?.revenue ?? null });
    s1.addRow({ item: '지출', current: num(sm.expense), previous: num(sm.previous?.expense), change: sm.change?.expense ?? null });
    s1.addRow({ item: '손익', current: num(sm.net), previous: num(sm.previous?.net), change: sm.change?.net ?? null }).font = { bold: true };
    if (r.payroll) {
      s1.addRow({ item: '인건비(지급 총액)', current: num(r.payroll.totals.gross), previous: num(r.payroll.previous?.gross), change: r.payroll.change?.gross ?? null });
    }
    s1.addRow({});
    s1.addRow({ item: `기간: ${r.period.label} (${r.period.from} ~ ${r.period.to})` });
    s1.addRow({ item: hasCompare ? `비교: ${COMPARE_MODE_LABELS[r.compare!.mode]} ${r.compare!.label} (${r.compare!.from} ~ ${r.compare!.to})` : '비교: 없음' });
    s1.addRow({ item: `사업부: ${r.businessUnit?.name ?? '전체'}` });
    s1.addRow({ item: `기준: ${r.basis}` });

    // 2) 월별 손익
    const s2 = this.sheet(wb, '월별 손익', [
      { header: '월', key: 'month', width: 10 },
      { header: '수입', key: 'revenue', width: 16, money: true },
      { header: '지출', key: 'expense', width: 16, money: true },
      { header: '손익', key: 'net', width: 16, money: true },
      ...(hasCompare
        ? [
          { header: '비교 월', key: 'pMonth', width: 10 },
          { header: '비교 수입', key: 'pRevenue', width: 16, money: true },
          { header: '비교 지출', key: 'pExpense', width: 16, money: true },
          { header: '비교 손익', key: 'pNet', width: 16, money: true },
        ]
        : []),
    ]);
    for (const x of r.monthly) {
      s2.addRow({
        month: x.month, revenue: num(x.revenue), expense: num(x.expense), net: num(x.net),
        ...(x.previous ? { pMonth: x.previous.month, pRevenue: num(x.previous.revenue), pExpense: num(x.previous.expense), pNet: num(x.previous.net) } : {}),
      });
    }
    s2.addRow({ month: '합계', revenue: num(sm.revenue), expense: num(sm.expense), net: num(sm.net), ...(sm.previous ? { pRevenue: num(sm.previous.revenue), pExpense: num(sm.previous.expense), pNet: num(sm.previous.net) } : {}) }).font = { bold: true };

    // 3) 사업부별
    const s3 = this.sheet(wb, '사업부별', [
      { header: '사업부', key: 'name', width: 20 },
      { header: '코드', key: 'code', width: 10 },
      { header: '수입', key: 'revenue', width: 16, money: true },
      { header: '지출', key: 'expense', width: 16, money: true },
      { header: '손익', key: 'net', width: 16, money: true },
    ]);
    for (const u of r.byBusinessUnit) s3.addRow({ name: u.name, code: u.code ?? '', revenue: num(u.revenue), expense: num(u.expense), net: num(u.net) });

    // 4) 예산 대비 실적
    const s4 = this.sheet(wb, '예산 대비 실적', [
      { header: '예산', key: 'budget', width: 26 },
      { header: '회계연도', key: 'year', width: 10 },
      { header: '사업부', key: 'unit', width: 16 },
      { header: '부서', key: 'dept', width: 14 },
      { header: '항목', key: 'category', width: 18 },
      { header: '승인액(전체)', key: 'approved', width: 16, money: true },
      { header: '기간 예산', key: 'periodBudget', width: 16, money: true },
      { header: '실적', key: 'actual', width: 16, money: true },
      { header: '차이', key: 'variance', width: 16, money: true },
      { header: '차이율(%)', key: 'rate', width: 11, pct: true },
      { header: '초과', key: 'over', width: 8 },
    ]);
    for (const l of r.budget.lines) {
      const row = s4.addRow({
        budget: l.budgetName,
        year: l.period === 'QUARTERLY' && l.quarter ? `${l.fiscalYear} ${l.quarter}분기` : `${l.fiscalYear}`,
        unit: l.businessUnit ?? '',
        dept: l.department ?? '',
        category: l.category,
        approved: num(l.approved),
        periodBudget: num(l.periodBudget),
        actual: num(l.actual),
        variance: num(l.variance),
        rate: l.varianceRate,
        over: l.overBudget ? '초과' : '',
      });
      if (l.overBudget) row.getCell('over').font = { bold: true, color: { argb: 'FFC00000' } };
    }
    const bt = r.budget.totals;
    s4.addRow({});
    s4.addRow({ budget: '합계', approved: num(bt.approved), periodBudget: num(bt.periodBudget), actual: num(bt.actual), variance: num(bt.variance), rate: bt.varianceRate, over: bt.overBudgetCount ? `${bt.overBudgetCount}건` : '' }).font = { bold: true };
    s4.addRow({ budget: '기간 예산 = 승인액 × (조회 기간과 겹치는 일수 ÷ 예산 기간 일수) · 실적 = 기간 내 승인된 지출의 예산 배분액' });

    // 5) 거래처별 실적
    const s5 = this.sheet(wb, '거래처별 실적', [
      { header: '거래처', key: 'name', width: 24 },
      { header: '수입', key: 'revenue', width: 16, money: true },
      { header: '지출', key: 'expense', width: 16, money: true },
      { header: '손익', key: 'net', width: 16, money: true },
      { header: '거래 건수', key: 'txCount', width: 10 },
      { header: '계약 건수', key: 'contracts', width: 10 },
      { header: '진행 중 계약', key: 'active', width: 12 },
      ...(r.permissions.contractAmount ? [{ header: '진행 중 계약 금액', key: 'activeAmount', width: 18, money: true }] : []),
    ]);
    for (const c of r.clients.rows) {
      s5.addRow({
        name: c.name, revenue: num(c.revenue), expense: num(c.expense), net: num(c.net), txCount: c.transactionCount,
        contracts: c.contractCount, active: c.activeContractCount,
        ...(r.permissions.contractAmount ? { activeAmount: num((c as { activeContractAmount?: string | null }).activeContractAmount) } : {}),
      });
    }
    s5.addRow({});
    s5.addRow({ name: '거래처 미지정', revenue: num(r.clients.unassigned.revenue), expense: num(r.clients.unassigned.expense) });

    // 6) 인건비 (payroll.manage 전용)
    if (r.payroll) {
      const s6 = this.sheet(wb, '인건비', [
        { header: '귀속 월', key: 'month', width: 10 },
        { header: '발행', key: 'published', width: 8 },
        { header: '지급일', key: 'payDate', width: 12 },
        { header: '인원', key: 'headcount', width: 8 },
        { header: '지급 총액', key: 'gross', width: 16, money: true },
        { header: '공제 총액', key: 'deduction', width: 16, money: true },
        { header: '실지급액', key: 'net', width: 16, money: true },
      ]);
      for (const p of r.payroll.months) {
        s6.addRow({ month: p.month, published: p.published ? '발행' : '미발행', payDate: p.payDate ?? '', headcount: p.headcount, gross: num(p.gross), deduction: num(p.deduction), net: num(p.net) });
      }
      s6.addRow({ month: '합계', gross: num(r.payroll.totals.gross), deduction: num(r.payroll.totals.deduction), net: num(r.payroll.totals.net) }).font = { bold: true };
    }

    await this.audit.forUser(auth, 'finance.business_report.exported', {
      metadata: {
        from: r.period.from, to: r.period.to, compare: r.compare?.mode ?? 'none', businessUnitId: r.businessUnit?.id ?? null,
        payroll: !!r.payroll, contractAmount: r.permissions.contractAmount,
      },
    });
    const ab = await wb.xlsx.writeBuffer();
    return { filename: `business-report-${r.period.from}_${r.period.to}.xlsx`, buffer: Buffer.from(ab as ArrayBuffer) };
  }
}
