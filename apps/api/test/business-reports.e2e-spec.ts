import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Workbook, type Worksheet } from 'exceljs';
import request from 'supertest';
import { resetConfigCache } from '../src/config/configuration';
import { BusinessReportsCronService } from '../src/modules/finance/business-reports-cron.service';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function binary(t: request.Test) {
  return t.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
}

async function readBook(buf: Buffer) {
  const wb = new Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

function headers(ws: Worksheet): string[] {
  return (ws.getRow(1).values as unknown[]).slice(1).map(String);
}

function rows(ws: Worksheet): Record<string, unknown>[] {
  const h = headers(ws);
  const out: Record<string, unknown>[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const v = (row.values as unknown[]).slice(1);
    const o: Record<string, unknown> = {};
    h.forEach((k, i) => { o[k] = v[i]; });
    out.push(o);
  });
  return out;
}

/** 10단계: 경영 리포트 (월별 손익 · 예산 대비 실적 · 거래처별 실적 · 인건비) + 엑셀 + 월간 자동 요약 */
describe('Business reports (경영 리포트)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let reader: Client;
  let employee: Client;
  let ownerId: string;
  let execId: string;
  let readerId: string;
  let unitA: string;
  let unitB: string;
  let clientX: string;
  let clientY: string;
  let clientZ: string;

  const Q1 = 'from=2026-01-01&to=2026-03-31';

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE');
    const rd = await createUser(orgId, 'EMPLOYEE');
    const em = await createUser(orgId, 'EMPLOYEE');
    await grantModule(orgId, rd.id, 'finance.read');
    execId = ex.id;
    readerId = rd.id;
    exec = await login(app, ex.email);
    reader = await login(app, rd.email);
    employee = await login(app, em.email);

    unitA = (await prisma.businessUnit.create({ data: { organizationId: orgId, name: '리포트 A', code: 'RPA' } })).id;
    unitB = (await prisma.businessUnit.create({ data: { organizationId: orgId, name: '리포트 B', code: 'RPB' } })).id;
    const mkClient = async (name: string) => (await prisma.client.create({ data: { organizationId: orgId, name, createdById: ownerId } })).id;
    clientX = await mkClient('거래처 X');
    clientY = await mkClient('거래처 Y');
    clientZ = await mkClient('거래처 Z');

    const tx = (d: string, type: 'REVENUE' | 'EXPENSE', total: string, extra: Partial<Prisma.FinancialTransactionUncheckedCreateInput> = {}) =>
      prisma.financialTransaction.create({
        data: {
          organizationId: orgId, txDate: new Date(`${d}T00:00:00Z`), type, description: `${type} ${d}`, supplyAmount: total, totalAmount: total,
          status: 'APPROVED', createdById: ownerId, ...extra,
        },
      });
    await tx('2026-01-05', 'REVENUE', '1000000.10', { businessUnitId: unitA, clientId: clientX });
    const e1 = await tx('2026-01-20', 'EXPENSE', '300000.20', { businessUnitId: unitA, clientId: clientX });
    await tx('2026-02-10', 'REVENUE', '2000000.25', { businessUnitId: unitB, clientId: clientY });
    await tx('2026-02-11', 'EXPENSE', '0.15', { businessUnitId: unitB });
    await tx('2026-03-31', 'REVENUE', '0.30', { businessUnitId: unitA });
    // 제외 대상: 승인 대기 / 삭제 / 기간 밖
    await tx('2026-03-15', 'EXPENSE', '999999', { status: 'PENDING' });
    await tx('2026-03-16', 'REVENUE', '888888', { deletedAt: new Date() });
    await tx('2026-04-01', 'REVENUE', '7');
    // 비교 기간
    await tx('2025-01-10', 'REVENUE', '500000', { businessUnitId: unitA, clientId: clientX });
    await tx('2025-12-31', 'EXPENSE', '100000');

    // 예산: 2026 연간 승인(사업 A) — 광고비 1,200,000 / 장비 365,000, 2분기 예산(겹치지 않음), 작성 중 예산(제외)
    const budget = await prisma.budget.create({
      data: {
        organizationId: orgId, name: '2026 사업 A', fiscalYear: 2026, businessUnitId: unitA, status: 'APPROVED', plannedAmount: '1565000', approvedAmount: '1565000', createdById: ownerId,
        lines: { create: [{ category: '광고비', plannedAmount: '1200000', approvedAmount: '1200000', position: 0 }, { category: '장비', plannedAmount: '365000', approvedAmount: '365000', position: 1 }] },
      },
      include: { lines: true },
    });
    const ad = budget.lines.find((l) => l.category === '광고비')!;
    await prisma.transactionAllocation.create({ data: { transactionId: e1.id, budgetLineId: ad.id, amount: '300000.20' } });
    await prisma.budget.create({
      data: {
        organizationId: orgId, name: '2분기 예산', fiscalYear: 2026, period: 'QUARTERLY', quarter: 2, status: 'APPROVED', approvedAmount: '1000', createdById: ownerId,
        lines: { create: [{ category: '기타', approvedAmount: '1000' }] },
      },
    });
    await prisma.budget.create({
      data: { organizationId: orgId, name: '작성 중', fiscalYear: 2026, status: 'DRAFT', createdById: ownerId, lines: { create: [{ category: '임시', approvedAmount: '5' }] } },
    });

    // 계약
    const ct = (clientId: string, status: 'ACTIVE' | 'EXPIRED', amount: string, n: string) =>
      prisma.contract.create({ data: { organizationId: orgId, clientId, title: n, number: n, status, startDate: new Date('2026-01-01T00:00:00Z'), amount, createdById: ownerId } });
    await ct(clientX, 'ACTIVE', '10000000.50', 'CT-1');
    await ct(clientX, 'EXPIRED', '1000', 'CT-2');
    await ct(clientZ, 'ACTIVE', '5000', 'CT-3');

    // 급여: 2월 발행(2명), 3월 작성 중(제외)
    const feb = await prisma.payrollRun.create({ data: { organizationId: orgId, month: '2026-02', payDate: new Date('2026-02-25T00:00:00Z'), status: 'PUBLISHED', createdById: ownerId } });
    await prisma.payslip.createMany({
      data: [
        { organizationId: orgId, runId: feb.id, userId: execId, grossPay: '3000000.50', totalDeduction: '300000', netPay: '2700000.50' },
        { organizationId: orgId, runId: feb.id, userId: readerId, grossPay: '2500000.25', totalDeduction: '250000.10', netPay: '2250000.15' },
      ],
    });
    const mar = await prisma.payrollRun.create({ data: { organizationId: orgId, month: '2026-03', payDate: new Date('2026-03-25T00:00:00Z'), createdById: ownerId } });
    await prisma.payslip.create({ data: { organizationId: orgId, runId: mar.id, userId: execId, grossPay: '999', netPay: '999' } });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('requires finance.read', async () => {
    expect((await employee.get(`/finance/reports/business?${Q1}`)).status).toBe(403);
    expect((await employee.get(`/finance/reports/business/export?${Q1}`)).status).toBe(403);
  });

  it('monthly P&L sums approved transactions exactly (Decimal) with last-year comparison', async () => {
    const res = await owner.get(`/finance/reports/business?${Q1}&compare=last_year`);
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b.period).toMatchObject({ preset: 'custom', from: '2026-01-01', to: '2026-03-31', label: '2026년 1분기' });
    expect(b.compare).toMatchObject({ mode: 'last_year', from: '2025-01-01', to: '2025-03-31' });
    expect(b.summary).toMatchObject({ revenue: '3000000.65', expense: '300000.35', net: '2700000.30', transactionCount: 5 });
    expect(b.summary.previous).toEqual({ revenue: '500000.00', expense: '0.00', net: '500000.00' });
    expect(b.summary.change).toEqual({ revenue: 500, expense: null, net: 440 });
    expect(b.monthly.map((m: { month: string; revenue: string; expense: string; net: string }) => [m.month, m.revenue, m.expense, m.net])).toEqual([
      ['2026-01', '1000000.10', '300000.20', '699999.90'],
      ['2026-02', '2000000.25', '0.15', '2000000.10'],
      ['2026-03', '0.30', '0.00', '0.30'],
    ]);
    expect(b.monthly[0].previous).toMatchObject({ month: '2025-01', revenue: '500000.00' });
    const units = Object.fromEntries(b.byBusinessUnit.map((u: { name: string; net: string }) => [u.name, u.net]));
    expect(units).toEqual({ '리포트 A': '700000.20', '리포트 B': '2000000.10' });
  });

  it('previous-period comparison and business unit filter', async () => {
    const jan = await owner.get('/finance/reports/business?from=2026-01-01&to=2026-01-31');
    expect(jan.body.compare).toMatchObject({ mode: 'previous', from: '2025-12-01', to: '2025-12-31' });
    expect(jan.body.summary.previous).toEqual({ revenue: '0.00', expense: '100000.00', net: '-100000.00' });
    const a = await owner.get(`/finance/reports/business?${Q1}&businessUnitId=${unitA}`);
    expect(a.body.businessUnit).toMatchObject({ id: unitA, name: '리포트 A' });
    expect(a.body.summary).toMatchObject({ revenue: '1000000.40', expense: '300000.20' });
    expect(a.body.clients.rows.map((c: { name: string }) => c.name)).toEqual(['거래처 X']);
    // 다른 조직·없는 사업 구분
    expect((await owner.get(`/finance/reports/business?${Q1}&businessUnitId=00000000-0000-4000-8000-000000000000`)).status).toBe(400);
  });

  it('validates periods and resolves presets', async () => {
    expect((await owner.get('/finance/reports/business?from=2026-03-01&to=2026-01-01')).status).toBe(400);
    expect((await owner.get('/finance/reports/business?from=2026-03-01')).status).toBe(400);
    expect((await owner.get('/finance/reports/business?from=2020-01-01&to=2026-01-01')).status).toBe(400);
    expect((await owner.get('/finance/reports/business?from=2026-02-30&to=2026-03-01')).status).toBe(400);
    const def = await owner.get('/finance/reports/business');
    expect(def.status).toBe(200);
    expect(def.body.period.preset).toBe('this_month');
    const y = await owner.get('/finance/reports/business?preset=this_year&compare=none');
    expect(y.body.monthly).toHaveLength(12);
    expect(y.body.compare).toBeNull();
    expect(y.body.summary.previous).toBeNull();
  });

  it('budget vs actual prorates the annual budget to the period and flags over-budget lines', async () => {
    const b = (await owner.get(`/finance/reports/business?${Q1}`)).body.budget;
    expect(b.lines).toHaveLength(2);
    const ad = b.lines.find((l: { category: string }) => l.category === '광고비');
    // 1,200,000 × 90/365 = 295,890.41 (최소 단위 반올림)
    expect(ad).toMatchObject({ budgetName: '2026 사업 A', approved: '1200000.00', periodBudget: '295890.41', actual: '300000.20', variance: '4109.79', varianceRate: 1.3, overBudget: true });
    const eq = b.lines.find((l: { category: string }) => l.category === '장비');
    expect(eq).toMatchObject({ periodBudget: '90000.00', actual: '0.00', variance: '-90000.00', varianceRate: -100, overBudget: false });
    expect(b.totals).toMatchObject({ approved: '1565000.00', periodBudget: '385890.41', actual: '300000.20', overBudgetCount: 1 });
    // 2분기만 조회하면 2분기 예산 포함, 실적 없음
    const q2 = (await owner.get('/finance/reports/business?from=2026-04-01&to=2026-06-30')).body.budget;
    expect(q2.lines.find((l: { category: string }) => l.category === '기타')).toMatchObject({ periodBudget: '1000.00', actual: '0.00' });
  });

  it('per-client performance with contract counts; amounts only with crm.contracts.amount', async () => {
    const ownerRes = (await owner.get(`/finance/reports/business?${Q1}&top=1`)).body.clients;
    expect(ownerRes.top.map((c: { name: string }) => c.name)).toEqual(['거래처 Y']);
    expect(ownerRes.rows.map((c: { name: string }) => c.name)).toEqual(['거래처 Y', '거래처 X', '거래처 Z']);
    const x = ownerRes.rows.find((c: { name: string }) => c.name === '거래처 X');
    expect(x).toMatchObject({ revenue: '1000000.10', expense: '300000.20', net: '699999.90', transactionCount: 2, contractCount: 2, activeContractCount: 1, activeContractAmount: '10000000.50' });
    expect(ownerRes.rows.find((c: { name: string }) => c.name === '거래처 Z')).toMatchObject({ revenue: '0.00', activeContractAmount: '5000.00' });
    expect(ownerRes.unassigned).toEqual({ revenue: '0.30', expense: '0.15' });

    const execRes = (await exec.get(`/finance/reports/business?${Q1}`)).body;
    expect(execRes.permissions).toEqual({ payroll: false, contractAmount: true });
    expect(execRes.clients.rows.find((c: { name: string }) => c.name === '거래처 X').activeContractAmount).toBe('10000000.50');

    const readerRes = (await reader.get(`/finance/reports/business?${Q1}`)).body;
    expect(readerRes.permissions).toEqual({ payroll: false, contractAmount: false });
    const rx = readerRes.clients.rows.find((c: { name: string }) => c.name === '거래처 X');
    expect(rx.contractCount).toBe(2);
    expect(rx).not.toHaveProperty('activeContractAmount');
    expect(JSON.stringify(readerRes)).not.toContain('10000000.50');
  });

  it('payroll section only for payroll.manage (published runs only)', async () => {
    const o = (await owner.get(`/finance/reports/business?${Q1}`)).body;
    expect(o.payroll.months.map((m: { month: string; published: boolean; gross: string; headcount: number }) => [m.month, m.published, m.headcount, m.gross])).toEqual([
      ['2026-01', false, 0, '0.00'],
      ['2026-02', true, 2, '5500000.75'],
      ['2026-03', false, 0, '0.00'],
    ]);
    expect(o.payroll.totals).toEqual({ gross: '5500000.75', deduction: '550000.10', net: '4950000.65', publishedMonths: 1 });
    const e = (await exec.get(`/finance/reports/business?${Q1}`)).body;
    expect(e).not.toHaveProperty('payroll');
    expect(JSON.stringify(e)).not.toContain('5500000.75');
  });

  it('XLSX export: one sheet per section, Korean headers, #,##0 format, same redactions, audited', async () => {
    const res = await binary(owner.get(`/finance/reports/business/export?${Q1}&compare=last_year`));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain(XLSX);
    expect(res.headers['content-disposition']).toContain('business-report-2026-01-01_2026-03-31.xlsx');
    const wb = await readBook(res.body as Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['요약', '월별 손익', '사업부별', '예산 대비 실적', '거래처별 실적', '인건비']);
    const summary = rows(wb.getWorksheet('요약')!);
    expect(summary[0]).toMatchObject({ 항목: '수입', '이번 기간': 3000000.65, '비교 기간': 500000, '증감률(%)': 500 });
    expect(summary.find((r) => r['항목'] === '손익')).toMatchObject({ '이번 기간': 2700000.3 });
    const monthly = wb.getWorksheet('월별 손익')!;
    expect(headers(monthly)).toEqual(['월', '수입', '지출', '손익', '비교 월', '비교 수입', '비교 지출', '비교 손익']);
    expect(rows(monthly)[1]).toMatchObject({ 월: '2026-02', 수입: 2000000.25, 지출: 0.15 });
    expect(monthly.getRow(2).getCell(2).numFmt).toBe('#,##0');
    const budget = rows(wb.getWorksheet('예산 대비 실적')!);
    expect(budget.find((r) => r['항목'] === '광고비')).toMatchObject({ '기간 예산': 295890.41, 실적: 300000.2, 초과: '초과' });
    const clients = wb.getWorksheet('거래처별 실적')!;
    expect(headers(clients)).toContain('진행 중 계약 금액');
    expect(rows(clients).find((r) => r['거래처'] === '거래처 X')).toMatchObject({ '계약 건수': 2, '진행 중 계약 금액': 10000000.5 });
    expect(rows(wb.getWorksheet('인건비')!).find((r) => r['귀속 월'] === '2026-02')).toMatchObject({ 발행: '발행', 인원: 2, '지급 총액': 5500000.75 });

    const log = await prisma.auditLog.findFirst({ where: { action: 'finance.business_report.exported', actorId: ownerId }, orderBy: { createdAt: 'desc' } });
    expect(log?.metadata).toMatchObject({ from: '2026-01-01', to: '2026-03-31', payroll: true, contractAmount: true });

    // 열람 전용: 인건비 시트·계약 금액 열 없음
    const r2 = await binary(reader.get(`/finance/reports/business/export?${Q1}`));
    expect(r2.status).toBe(200);
    const wb2 = await readBook(r2.body as Buffer);
    expect(wb2.worksheets.map((w) => w.name)).not.toContain('인건비');
    expect(headers(wb2.getWorksheet('거래처별 실적')!)).not.toContain('진행 중 계약 금액');
    expect(headers(wb2.getWorksheet('월별 손익')!)).toContain('비교 수입');
  });

  it('cron endpoint: 404 without CRON_SECRET, 401 with a wrong secret', async () => {
    const cron = (secret?: string) => {
      const r = request(app.getHttpServer()).get('/api/v1/finance/reports/cron');
      return secret ? r.set('Authorization', `Bearer ${secret}`) : r;
    };
    delete process.env.CRON_SECRET;
    resetConfigCache();
    expect((await cron()).status).toBe(404);
    process.env.CRON_SECRET = 'report-secret';
    resetConfigCache();
    expect((await cron('wrong')).status).toBe(401);
    expect((await owner.agent.get('/api/v1/finance/reports/cron')).status).toBe(401);
    const ok = await cron('report-secret');
    expect(ok.status).toBe(200);
    delete process.env.CRON_SECRET;
    resetConfigCache();
  });

  it('monthly summary notifies OWNER/EXECUTIVE once per month (idempotent, concurrent-safe)', async () => {
    const svc = app.get(BusinessReportsCronService);
    await prisma.notification.deleteMany({ where: { title: { startsWith: '지난달 경영 요약' } } });
    await prisma.businessReportRun.deleteMany({});

    // 2026-02-01 10:00 KST → 1월 요약
    const r1 = await svc.run(new Date('2026-02-01T01:00:00Z'));
    expect(r1).toMatchObject({ period: '2026-01', sent: 1, recipients: 2 });
    const n = await prisma.notification.findMany({ where: { title: '지난달 경영 요약 (2026년 1월)' } });
    expect(n.map((x) => x.userId).sort()).toEqual([ownerId, execId].sort());
    expect(n[0].body).toContain('수입 ₩1,000,000');
    expect(n[0].body).toContain('지출 ₩300,000');
    expect(n[0].body).toContain('예산 초과 항목');
    expect(n[0].link).toBe('/admin/finance/business-report?from=2026-01-01&to=2026-01-31');
    const run = await prisma.businessReportRun.findFirstOrThrow({ where: { organizationId: orgId, period: '2026-01' } });
    expect(run.summary).toMatchObject({ revenue: '1000000.10', expense: '300000.20', net: '699999.90' });

    // 다시 실행해도(2일·3일 재시도 포함) 한 번만
    const r2 = await svc.run(new Date('2026-02-02T01:00:00Z'));
    expect(r2).toMatchObject({ sent: 0, skipped: 1 });
    expect(await prisma.notification.count({ where: { title: '지난달 경영 요약 (2026년 1월)' } })).toBe(2);

    // 4일 이후에는 동작하지 않음
    expect(await svc.run(new Date('2026-02-15T01:00:00Z'))).toMatchObject({ reason: 'not_due', sent: 0 });

    // 동시 실행: 한 번만 발송
    const [a, b] = await Promise.all([svc.sendFor(orgId, 2026, 2), svc.sendFor(orgId, 2026, 2)]);
    expect([a, b].filter((x) => x != null)).toHaveLength(1);
    expect(await prisma.notification.count({ where: { title: '지난달 경영 요약 (2026년 2월)' } })).toBe(2);
    // 2월은 1월 대비 증감률 표시
    const feb = await prisma.notification.findFirstOrThrow({ where: { title: '지난달 경영 요약 (2026년 2월)' } });
    expect(feb.body).toContain('전월 대비 +100%');
    // 열람 권한만 있는 직원은 받지 않음
    expect(await prisma.notification.count({ where: { userId: readerId, title: { startsWith: '지난달 경영 요약' } } })).toBe(0);
  });
});
