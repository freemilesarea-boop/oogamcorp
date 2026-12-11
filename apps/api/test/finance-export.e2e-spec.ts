import { INestApplication } from '@nestjs/common';
import { Workbook, type Worksheet } from 'exceljs';
import type request from 'supertest';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** 바이너리 응답 수집 */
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

/** 시트 → 헤더 이름 기준 객체 배열 (빈 행 제외) */
function rows(ws: Worksheet): Record<string, unknown>[] {
  const header = (ws.getRow(1).values as unknown[]).slice(1).map(String);
  const out: Record<string, unknown>[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const v = (row.values as unknown[]).slice(1);
    const o: Record<string, unknown> = {};
    header.forEach((h, i) => { o[h] = v[i]; });
    out.push(o);
  });
  return out;
}

describe('Finance XLSX exports (budget vs actual, transactions)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let employee: Client;
  let reader: Client;
  let unitId: string;
  let otherUnitId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' });
    const r = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' });
    await grantModule(orgId, r.id, 'finance.read');
    exec = await login(app, ex.email);
    employee = await login(app, e.email);
    reader = await login(app, r.email);
    unitId = (await owner.post('/finance/business-units', { name: '엑셀 사업', code: 'XLS' })).body.id;
    otherUnitId = (await owner.post('/finance/business-units', { name: '다른 사업', code: 'OTH' })).body.id;

    // 승인 예산 2건(사업 구분 다름) + 작성 중 예산 1건
    const mkBudget = async (name: string, unit: string, lines: { category: string; plannedAmount: string }[], approve: boolean) => {
      const b = await owner.post('/finance/budgets', { name, fiscalYear: 2026, businessUnitId: unit, lines });
      expect(b.status).toBe(201);
      if (approve) {
        expect((await owner.post(`/finance/budgets/${b.body.id}/submit`)).status).toBe(201);
        expect((await exec.post(`/finance/budgets/${b.body.id}/approve`, {})).status).toBe(201);
      }
      return (await owner.get(`/finance/budgets/${b.body.id}`)).body as { id: string; lines: { id: string }[] };
    };
    const a = await mkBudget('엑셀 예산 A', unitId, [{ category: '인건비', plannedAmount: '1000000.50' }, { category: '장비', plannedAmount: '300000' }], true);
    const b = await mkBudget('엑셀 예산 B', otherUnitId, [{ category: '마케팅', plannedAmount: '500000' }], true);
    await mkBudget('작성 중 예산', unitId, [{ category: '기타', plannedAmount: '700000' }], false);

    // 승인된 지출(배분 포함) / 승인 대기 지출 / 수입 / 다른 연도
    const tx = async (body: object, approve: boolean) => {
      const t = await owner.post('/finance/transactions', body);
      expect(t.status).toBe(201);
      if (approve) {
        expect((await owner.post(`/finance/transactions/${t.body.id}/submit`)).status).toBe(201);
        expect((await exec.post(`/finance/transactions/${t.body.id}/approve`)).status).toBe(201);
      }
      return t.body;
    };
    await tx({ txDate: '2026-02-10', type: 'EXPENSE', description: '개발자 급여', supplyAmount: '400000.25', businessUnitId: unitId, allocations: [{ budgetLineId: a.lines[0].id, amount: '400000.25' }] }, true);
    await tx({ txDate: '2026-03-05', type: 'EXPENSE', description: '노트북', supplyAmount: '200000', autoVat: true, businessUnitId: unitId, allocations: [{ budgetLineId: a.lines[1].id, amount: '220000' }] }, true);
    await tx({ txDate: '2026-04-01', type: 'EXPENSE', description: '광고', supplyAmount: '100000', businessUnitId: otherUnitId, allocations: [{ budgetLineId: b.lines[0].id, amount: '100000' }] }, true);
    await tx({ txDate: '2026-05-01', type: 'EXPENSE', description: '승인 대기 지출', supplyAmount: '50000', businessUnitId: unitId, allocations: [{ budgetLineId: a.lines[0].id, amount: '50000' }], submit: true }, false);
    await tx({ txDate: '2026-06-01', type: 'REVENUE', description: '=SUM(A1:A2) 매출', supplyAmount: '900000', businessUnitId: unitId }, true);
    await tx({ txDate: '2025-12-31', type: 'EXPENSE', description: '작년 지출', supplyAmount: '1000', businessUnitId: unitId }, false);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('requires finance.read (403 otherwise)', async () => {
    expect((await employee.get('/finance/budgets/export?fiscalYear=2026')).status).toBe(403);
    expect((await employee.get('/finance/transactions/export/xlsx')).status).toBe(403);
    expect((await reader.get('/finance/budgets/export')).status).toBe(400); // 회계연도 필수
    const r = await binary(reader.get('/finance/budgets/export?fiscalYear=2026'));
    expect(r.status).toBe(200);
  });

  it('budget vs actual workbook matches budget list and dashboard numbers', async () => {
    const res = await binary(owner.get('/finance/budgets/export?fiscalYear=2026'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain(XLSX);
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.headers['content-disposition']).toContain('budget-vs-actual-2026.xlsx');
    const wb = await readBook(res.body as Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['예산 요약', '예산 항목', '거래 내역']);

    // 시트 1: 예산별 — 예산 목록 API 와 같은 값
    const list = (await owner.get('/finance/budgets?fiscalYear=2026&pageSize=100')).body.items as {
      name: string; plannedAmount: string; approvedAmount: string; executedAmount: string; remainingAmount: string; executionRate: number;
      lines: { category: string; plannedAmount: string; approvedAmount: string; executedAmount: string; remainingAmount: string; executionRate: number }[];
    }[];
    expect(list).toHaveLength(3);
    const s1 = rows(wb.getWorksheet('예산 요약')!);
    for (const b of list) {
      const r = s1.find((x) => x['예산'] === b.name)!;
      expect(r).toBeTruthy();
      expect(r['편성액']).toBe(Number(b.plannedAmount));
      expect(r['승인액']).toBe(Number(b.approvedAmount));
      expect(r['집행액(실적)']).toBe(Number(b.executedAmount));
      expect(r['잔액']).toBe(Number(b.remainingAmount));
      expect(r['집행률(%)']).toBe(b.executionRate);
    }
    const a = s1.find((x) => x['예산'] === '엑셀 예산 A')!;
    expect(a['집행액(실적)']).toBe(620000.25); // 승인 대기 지출은 제외
    expect(a['상태']).toBe('승인');

    // 대시보드 기준 합계 행 = /finance/dashboard budget
    const dash = (await owner.get('/finance/dashboard?year=2026')).body;
    const dashRow = s1.find((x) => String(x['예산']).includes('대시보드 기준'))!;
    expect(dashRow['편성액']).toBe(Number(dash.budget.planned));
    expect(dashRow['승인액']).toBe(Number(dash.budget.approved));
    expect(dashRow['집행액(실적)']).toBe(Number(dash.budget.executed));
    expect(dashRow['잔액']).toBe(Number(dash.budget.remaining));
    expect(dashRow['집행률(%)']).toBe(dash.budget.executionRate);
    const allRow = s1.find((x) => x['예산'] === '합계 (전체)')!;
    expect(allRow['편성액']).toBe(Number(dash.budget.planned) + 700000);

    // 시트 2: 예산 항목
    const s2 = rows(wb.getWorksheet('예산 항목')!);
    expect(s2).toHaveLength(4);
    const line = s2.find((x) => x['예산'] === '엑셀 예산 A' && x['항목'] === '장비')!;
    const apiLine = list.find((b) => b.name === '엑셀 예산 A')!.lines.find((l) => l.category === '장비')!;
    expect(line['집행액(실적)']).toBe(Number(apiLine.executedAmount));
    expect(line['잔액']).toBe(Number(apiLine.remainingAmount));
    expect(line['집행률(%)']).toBe(apiLine.executionRate);

    // 시트 3: 회계연도 거래 (작년 거래 제외, 모든 상태)
    const s3 = rows(wb.getWorksheet('거래 내역')!);
    expect(s3).toHaveLength(5);
    expect(s3.map((x) => x['거래일'])).toEqual(['2026-02-10', '2026-03-05', '2026-04-01', '2026-05-01', '2026-06-01']);
    const approvedExpense = s3.filter((x) => x['구분'] === '지출' && x['상태'] === '승인').reduce((acc, x) => acc + Number(x['합계']), 0);
    expect(approvedExpense).toBeCloseTo(Number(dash.totals.expense), 2);
    // 수식처럼 보이는 문자열은 값(문자열)으로만 저장
    const rev = wb.getWorksheet('거래 내역')!.getRow(6).getCell(8);
    expect(rev.type).not.toBe(6 /* Formula */);
    expect(rev.value).toBe('=SUM(A1:A2) 매출');

    expect(await prisma.auditLog.count({ where: { action: 'finance.budget_report.exported' } })).toBeGreaterThanOrEqual(1);
  });

  it('filters by business unit', async () => {
    const res = await binary(owner.get(`/finance/budgets/export?fiscalYear=2026&businessUnitId=${otherUnitId}`));
    const wb = await readBook(res.body as Buffer);
    const s1 = rows(wb.getWorksheet('예산 요약')!);
    expect(s1.filter((x) => String(x['예산']).startsWith('엑셀') || x['예산'] === '작성 중 예산').map((x) => x['예산'])).toEqual(['엑셀 예산 B']);
    expect(rows(wb.getWorksheet('거래 내역')!).map((x) => x['적요'])).toEqual(['광고']);
  });

  it('transactions XLSX for a date range', async () => {
    const res = await binary(reader.get('/finance/transactions/export/xlsx?from=2026-03-01&to=2026-05-31'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain(XLSX);
    expect(res.headers['content-disposition']).toContain('transactions-2026-03-01_2026-05-31.xlsx');
    const wb = await readBook(res.body as Buffer);
    const tx = rows(wb.getWorksheet('거래 내역')!);
    expect(tx.map((x) => x['적요'])).toEqual(['노트북', '광고', '승인 대기 지출']);
    const nb = tx[0];
    expect(nb['공급가액']).toBe(200000);
    expect(nb['부가세']).toBe(20000);
    expect(nb['합계']).toBe(220000);
    expect(String(nb['예산 배분'])).toContain('엑셀 예산 A/장비');
    // 목록 API 합계와 일치
    const list = (await reader.get('/finance/transactions?from=2026-03-01&to=2026-05-31&pageSize=100')).body;
    const sum = tx.filter((x) => x['구분'] === '지출').reduce((a, x) => a + Number(x['합계']), 0);
    expect(sum).toBe(Number(list.summary.expense));
    const summary = rows(wb.getWorksheet('요약')!).filter((x) => x['건수']);
    expect(summary.reduce((a, x) => a + Number(x['건수']), 0)).toBe(3);
    expect(await prisma.auditLog.count({ where: { action: 'finance.transaction.exported' } })).toBeGreaterThanOrEqual(1);
  });
});
