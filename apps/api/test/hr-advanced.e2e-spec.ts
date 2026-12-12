import { INestApplication } from '@nestjs/common';
import { PERMISSION_KEYS } from '@oogam/shared';
import { createApp, createUser, login, prisma, resetDatabase, TEST_PASSWORD, type Client } from './helpers';
import { hashPassword } from '../src/modules/auth/password';

/** 9단계: 인사 고도화 — 급여명세서, 입사·퇴사 체크리스트, 재직·경력증명서 */
describe('HR advanced', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let ownerId: string;
  let executive: Client;
  let empA: Client;
  let aId: string;
  let empB: Client;
  let bId: string;
  let empC: Client;
  let runId: string;
  let slipA: string;
  let slipB: string;
  let other: Client;

  const year = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 4);

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const e = await createUser(orgId, 'EXECUTIVE');
    const a = await createUser(orgId, 'EMPLOYEE', { name: '김직원' });
    const b = await createUser(orgId, 'EMPLOYEE', { name: '박팀장' });
    const c = await createUser(orgId, 'EMPLOYEE', { name: '최동료' });
    aId = a.id;
    bId = b.id;
    executive = await login(app, e.email);
    empA = await login(app, a.email);
    empB = await login(app, b.email);
    empC = await login(app, c.email);
    // A: 부서장 B 인 부서 소속, 입사일·직함
    const dept = await prisma.department.create({ data: { organizationId: orgId, name: '운영팀', managerId: bId } });
    await prisma.membership.update({ where: { organizationId_userId: { organizationId: orgId, userId: aId } }, data: { departmentId: dept.id, title: '매니저', hireDate: new Date('2025-03-02') } });
    // A 의 11월 출퇴근 기록 1건 (09:00~18:00 KST)
    await prisma.attendanceRecord.create({
      data: { organizationId: orgId, userId: aId, workDate: new Date('2026-11-03'), clockInAt: new Date('2026-11-03T00:00:00Z'), clockOutAt: new Date('2026-11-03T09:00:00Z') },
    });
    await prisma.systemSetting.create({ data: { organizationId: orgId, key: 'company.info', value: { name: '오감', ceo: '홍대표', address: '서울시' } } });

    // 다른 조직 (격리 확인)
    const otherOrg = await prisma.organization.create({ data: { name: '타사', slug: `other-${Date.now()}` } });
    const role = await prisma.role.create({ data: { organizationId: otherOrg.id, key: 'OWNER', name: '대표', isSystem: true, rank: 100 } });
    const perms = await prisma.permission.findMany({ where: { key: { in: PERMISSION_KEYS } } });
    await prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
    const ou = await prisma.user.create({ data: { email: `other-owner-${Date.now()}@test.oogam`, name: '타사 대표', status: 'ACTIVE', passwordHash: await hashPassword(TEST_PASSWORD) } });
    await prisma.membership.create({ data: { organizationId: otherOrg.id, userId: ou.id, roleId: role.id } });
    other = await login(app, ou.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  // ───────────── 급여명세서 ─────────────

  it('only payroll.manage (owner by default) can manage payroll', async () => {
    expect((await executive.get('/hr/payroll/runs')).status).toBe(403);
    expect((await empA.post('/hr/payroll/runs', { month: '2026-11', payDate: '2026-12-10' })).status).toBe(403);
    expect((await executive.post('/hr/payroll/suggest-deductions', { gross: '1000' })).status).toBe(403);
  });

  it('creates a run with a payslip per active employee, prefilled from attendance', async () => {
    const res = await owner.post('/hr/payroll/runs', { month: '2026-11', payDate: '2026-12-10' });
    expect(res.status).toBe(201);
    runId = res.body.id;
    expect(res.body).toEqual(expect.objectContaining({ month: '2026-11', payDate: '2026-12-10', status: 'DRAFT' }));
    const ids = res.body.payslips.map((p: { userId: string }) => p.userId);
    expect(ids).toEqual(expect.arrayContaining([aId, bId]));
    // 시드 대표의 입사일은 오늘(12월) → 11월 명세서 대상이 아니다
    expect(ids).not.toContain(ownerId);
    const a = res.body.payslips.find((p: { userId: string }) => p.userId === aId);
    slipA = a.id;
    slipB = res.body.payslips.find((p: { userId: string }) => p.userId === bId).id;
    expect(a).toEqual(expect.objectContaining({ name: '김직원', department: '운영팀', items: [], grossPay: '0', netPay: '0', workDays: 1 }));
    expect(a.workMinutes).toBeGreaterThan(0);
    expect(res.body.payslips.find((p: { userId: string }) => p.userId === bId).workDays).toBeNull();
    expect((await owner.post('/hr/payroll/runs', { month: '2026-11', payDate: '2026-12-10' })).status).toBe(409);
    expect((await owner.post('/hr/payroll/runs', { month: '2026-13', payDate: '2026-12-10' })).status).toBe(400);
    expect(await prisma.auditLog.count({ where: { action: 'payroll.run.created', entityId: runId } })).toBe(1);
  });

  it('recomputes totals exactly with decimals and validates items', async () => {
    const items = [
      { kind: 'EARNING', code: 'BASE', label: '기본급', amount: '0.1' },
      { kind: 'EARNING', code: 'MEAL', label: '식대', amount: '0.2' },
      { kind: 'DEDUCTION', code: 'NATIONAL_PENSION', label: '국민연금', amount: '0.05' },
    ];
    const res = await owner.put(`/hr/payroll/payslips/${slipA}`, { items, memo: '11월분' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ grossPay: '0.3', totalDeduction: '0.05', netPay: '0.25', memo: '11월분' }));
    const row = await prisma.payslip.findUniqueOrThrow({ where: { id: slipA } });
    expect(row.grossPay.toString()).toBe('0.3');
    expect(row.netPay.toString()).toBe('0.25');

    const bad = (amount: string) => owner.put(`/hr/payroll/payslips/${slipA}`, { items: [{ kind: 'EARNING', code: 'BASE', label: '기본급', amount }] });
    expect((await bad('-1')).status).toBe(400);
    expect((await bad('NaN')).status).toBe(400);
    expect((await bad('1e9')).status).toBe(400);
    expect((await owner.put(`/hr/payroll/payslips/${slipA}`, { items: Array.from({ length: 31 }, () => ({ kind: 'EARNING', code: 'A', label: 'a', amount: '1' })) })).status).toBe(400);
    expect((await owner.put(`/hr/payroll/payslips/${slipA}`, { items: [{ kind: 'BONUS', code: 'A', label: 'a', amount: '1' }] })).status).toBe(400);
    expect((await owner.put(`/hr/payroll/payslips/${slipA}`, { items: [{ kind: 'DEDUCTION', code: 'A', label: 'a', amount: '1' }] })).status).toBe(400);

    // 실제 금액으로 저장
    const real = await owner.put(`/hr/payroll/payslips/${slipA}`, {
      items: [
        { kind: 'EARNING', code: 'BASE', label: '기본급', amount: '3000000' },
        { kind: 'EARNING', code: 'MEAL', label: '식대', amount: '200000' },
        { kind: 'DEDUCTION', code: 'NATIONAL_PENSION', label: '국민연금', amount: '135000' },
      ],
    });
    expect(real.body.netPay).toBe('3065000');
    // 감사 로그에는 금액·항목이 남지 않는다
    const logs = await prisma.auditLog.findMany({ where: { action: 'payroll.payslip.updated', entityId: slipA } });
    expect(logs.length).toBeGreaterThan(0);
    const dump = JSON.stringify(logs.map((l) => l.metadata));
    expect(dump).not.toContain('3000000');
    expect(dump).not.toContain('기본급');
    expect(dump).toContain('2026-11');
  });

  it('suggests deductions with 2026 rates', async () => {
    const res = await owner.post('/hr/payroll/suggest-deductions', { gross: '3000000', incomeTax: '74350' });
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.items.map((i: { code: string; amount: string }) => [i.code, i.amount]));
    expect(by).toEqual({ NATIONAL_PENSION: '135000', HEALTH_INSURANCE: '106350', LONG_TERM_CARE: '13770', EMPLOYMENT_INSURANCE: '27000', INCOME_TAX: '74350', LOCAL_INCOME_TAX: '7430' });
    expect(res.body.note).toContain('제안값');
    expect((await owner.post('/hr/payroll/suggest-deductions', { gross: '-5' })).status).toBe(400);
  });

  it('employees cannot see draft payslips', async () => {
    expect((await empA.get('/hr/me/payslips')).body).toEqual([]);
    expect((await empA.get(`/hr/me/payslips/${slipA}`)).status).toBe(404);
  });

  it('publishes, notifies each employee, and employees see only their own', async () => {
    const res = await owner.post(`/hr/payroll/runs/${runId}/publish`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('PUBLISHED');
    const notes = await prisma.notification.findMany({ where: { userId: aId, type: 'SYSTEM' } });
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe('2026-11 급여명세서가 발행되었습니다');
    expect(notes[0].link).toBe(`/admin/me/payslips/${slipA}`);
    expect(await prisma.notification.count({ where: { userId: bId, link: `/admin/me/payslips/${slipB}` } })).toBe(1);

    const list = await empA.get('/hr/me/payslips');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toEqual(expect.objectContaining({ id: slipA, month: '2026-11', netPay: '3065000', viewedAt: null }));
    expect((await empA.get(`/hr/me/payslips/${slipB}`)).status).toBe(404);

    const detail = await empA.get(`/hr/me/payslips/${slipA}`);
    expect(detail.status).toBe(200);
    expect(detail.body.items).toHaveLength(3);
    expect(detail.body.company).toEqual(expect.objectContaining({ name: '오감', representative: '홍대표' }));
    expect(detail.body.viewedAt).not.toBeNull();
    expect((await prisma.payslip.findUniqueOrThrow({ where: { id: slipA } })).viewedAt).not.toBeNull();
    expect((await prisma.notification.findFirstOrThrow({ where: { id: notes[0].id } })).readAt).not.toBeNull();
    // 열람 현황
    const runs = await owner.get('/hr/payroll/runs');
    expect(runs.body[0]).toEqual(expect.objectContaining({ id: runId, viewedCount: 1, netTotal: '3065000' }));
  });

  it('published payslips are locked; unpublish hides them again', async () => {
    expect((await owner.put(`/hr/payroll/payslips/${slipA}`, { items: [] })).status).toBe(400);
    expect((await owner.del(`/hr/payroll/runs/${runId}`)).status).toBe(400);
    const un = await owner.post(`/hr/payroll/runs/${runId}/unpublish`);
    expect(un.status).toBe(200);
    expect(un.body.status).toBe('DRAFT');
    expect((await empA.get('/hr/me/payslips')).body).toEqual([]);
    expect(await prisma.auditLog.count({ where: { action: 'payroll.run.unpublished', entityId: runId } })).toBe(1);
    expect((await owner.post(`/hr/payroll/runs/${runId}/publish`)).status).toBe(200);
  });

  it('exports the run as XLSX', async () => {
    const res = await owner.get(`/hr/payroll/runs/${runId}/export`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toContain('payroll-2026-11.xlsx');
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect((await executive.get(`/hr/payroll/runs/${runId}/export`)).status).toBe(403);
  });

  it('copies items from the previous month into a new run', async () => {
    const res = await owner.post('/hr/payroll/runs', { month: '2026-12', payDate: '2027-01-10' });
    expect(res.status).toBe(201);
    const a = res.body.payslips.find((p: { userId: string }) => p.userId === aId);
    expect(a.items.map((i: { code: string }) => i.code)).toEqual(['BASE', 'MEAL', 'NATIONAL_PENSION']);
    expect(a.netPay).toBe('3065000');
    expect(a.workDays).toBeNull();
    // 초안 삭제 가능
    expect((await owner.del(`/hr/payroll/runs/${res.body.id}`)).status).toBe(200);
  });

  // ───────────── 입사·퇴사 체크리스트 ─────────────

  let checklistId: string;
  it('creates default templates lazily (once)', async () => {
    expect(await prisma.checklistTemplate.count()).toBe(0);
    const res = await owner.get('/hr/checklists/templates');
    expect(res.status).toBe(200);
    expect(res.body.map((t: { name: string }) => t.name)).toEqual(['기본 입사 체크리스트', '기본 퇴사 체크리스트']);
    expect(res.body[0].items.map((i: { title: string }) => i.title)).toEqual(['근로계약서 작성', '4대보험 취득 신고', '계정·메일 발급', '장비 지급', '오리엔테이션', '수습 평가']);
    await owner.get('/hr/checklists/templates');
    expect(await prisma.checklistTemplate.count({ where: { organizationId: orgId } })).toBe(2);
    expect((await empA.get('/hr/checklists/templates')).status).toBe(403);
  });

  it('starts a checklist with due dates and resolved assignees, notifying assignees', async () => {
    const res = await owner.post('/hr/checklists', { userId: aId, kind: 'ONBOARDING', startDate: '2026-12-01' });
    expect(res.status).toBe(201);
    checklistId = res.body.id;
    const by = Object.fromEntries(res.body.items.map((i: { title: string; assignee: { id: string }; dueDate: string }) => [i.title, i]));
    expect(by['근로계약서 작성'].assignee.id).toBe(ownerId);
    expect(by['근로계약서 작성'].dueDate).toBe('2026-12-01');
    expect(by['4대보험 취득 신고'].dueDate).toBe('2026-12-15');
    expect(by['장비 지급'].assignee.id).toBe(bId); // 부서장
    expect(by['오리엔테이션'].assignee.id).toBe(aId); // 대상 직원
    expect(by['수습 평가'].dueDate).toBe('2027-03-01'); // +90일
    expect(res.body.subject).toEqual(expect.objectContaining({ id: aId, name: '김직원' }));
    expect(await prisma.notification.count({ where: { userId: aId, entityId: checklistId } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: bId, entityId: checklistId } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: ownerId, entityId: checklistId } })).toBe(0);
    expect((await empA.post('/hr/checklists', { userId: aId, kind: 'ONBOARDING', startDate: '2026-12-01' })).status).toBe(403);
  });

  it('assignees toggle their own items; non-assignees get 403', async () => {
    const mine = await empA.get('/hr/me/checklist-items');
    expect(mine.body.map((i: { title: string }) => i.title)).toEqual(['오리엔테이션']);
    expect((await empA.get('/hr/me/checklist-items/count')).body).toEqual({ count: 1 });
    const orientation = mine.body[0].id;
    const detail = await empA.get(`/hr/checklists/${checklistId}`);
    expect(detail.status).toBe(200);
    const equipment = detail.body.items.find((i: { title: string }) => i.title === '장비 지급').id;

    const t = await empA.post(`/hr/checklists/items/${orientation}/toggle`, { done: true });
    expect(t.status).toBe(200);
    expect(t.body.done).toBe(1);
    expect((await empA.get('/hr/me/checklist-items/count')).body).toEqual({ count: 0 });
    expect((await empA.post(`/hr/checklists/items/${equipment}/toggle`, { done: true })).status).toBe(403);
    expect((await empC.post(`/hr/checklists/items/${equipment}/toggle`, { done: true })).status).toBe(403);
    expect((await empC.get(`/hr/checklists/${checklistId}`)).status).toBe(404);
    expect((await empB.post(`/hr/checklists/items/${equipment}/toggle`, { done: true })).status).toBe(200);

    // 대상 직원은 본인 체크리스트를 본다
    expect((await empA.get('/hr/me/checklists')).body.map((c: { id: string }) => c.id)).toEqual([checklistId]);
    // 관리자가 나머지를 완료하면 체크리스트 완료
    for (const it of detail.body.items) if (!['오리엔테이션', '장비 지급'].includes(it.title)) await owner.post(`/hr/checklists/items/${it.id}/toggle`, { done: true });
    expect((await prisma.employeeChecklist.findUniqueOrThrow({ where: { id: checklistId } })).completedAt).not.toBeNull();
    expect((await owner.get('/hr/checklists?status=open')).body).toHaveLength(0);
    const done = await owner.get('/hr/checklists?status=done');
    expect(done.body[0]).toEqual(expect.objectContaining({ id: checklistId, total: 6, done: 6 }));
    // 다시 열면 완료 해제
    await empA.post(`/hr/checklists/items/${orientation}/toggle`, { done: false });
    expect((await prisma.employeeChecklist.findUniqueOrThrow({ where: { id: checklistId } })).completedAt).toBeNull();
  });

  // ───────────── 증명서 ─────────────

  let certA: string;
  it('employees self-issue 재직증명서 with sequential numbers per year and a snapshot', async () => {
    const r1 = await empA.post('/hr/certificates/me', { type: 'EMPLOYMENT', purpose: '은행 제출' });
    expect(r1.status).toBe(201);
    certA = r1.body.id;
    expect(r1.body.number).toBe(`OG-${year}-0001`);
    expect(r1.body.snapshot).toEqual(expect.objectContaining({
      name: '김직원', department: '운영팀', title: '매니저', hireDate: '2025-03-02', endDate: null, organizationName: '오감', representative: '홍대표', address: '서울시',
    }));
    const r2 = await empA.post('/hr/certificates/me', { type: 'EMPLOYMENT', purpose: '비자 신청' });
    expect(r2.body.number).toBe(`OG-${year}-0002`);
    expect((await empA.post('/hr/certificates/me', { type: 'CAREER', purpose: 'x' })).status).toBe(400);
    expect((await empA.post('/hr/certificates/me', { type: 'EMPLOYMENT', purpose: 'x'.repeat(101) })).status).toBe(400);
    expect((await empA.get('/hr/certificates/me')).body).toHaveLength(2);
    expect((await empA.get(`/hr/certificates/${certA}`)).status).toBe(200);
    expect((await empC.get(`/hr/certificates/${certA}`)).status).toBe(404);
    expect((await empA.get('/hr/certificates')).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: 'hr.certificate.issued', entityId: certA } })).toBe(1);
  });

  it('경력증명서 only for resigned employees (by employees.manage)', async () => {
    expect((await owner.post('/hr/certificates', { userId: aId, type: 'CAREER', purpose: '이직' })).status).toBe(400);
    await prisma.membership.update({ where: { organizationId_userId: { organizationId: orgId, userId: bId } }, data: { employmentStatus: 'RESIGNED' } });
    expect((await owner.post('/hr/certificates', { userId: bId, type: 'EMPLOYMENT', purpose: '이직' })).status).toBe(400);
    const res = await owner.post('/hr/certificates', { userId: bId, type: 'CAREER', purpose: '이직', endDate: '2026-12-31', duties: '운영 관리' });
    expect(res.status).toBe(201);
    expect(res.body.number).toBe(`OG-${year}-0003`);
    expect(res.body.snapshot).toEqual(expect.objectContaining({ name: '박팀장', endDate: '2026-12-31', duties: '운영 관리' }));
    expect((await empC.post('/hr/certificates', { userId: bId, type: 'CAREER', purpose: '이직' })).status).toBe(403);
    const list = await owner.get(`/hr/certificates?userId=${bId}`);
    expect(list.body).toHaveLength(1);
    // 퇴사자는 새 급여 묶음에서 빠진다
    const run = await owner.post('/hr/payroll/runs', { month: '2027-01', payDate: '2027-02-10' });
    expect(run.body.payslips.map((p: { userId: string }) => p.userId)).not.toContain(bId);
  });

  it('isolates organizations', async () => {
    const r = await other.post('/hr/certificates/me', { type: 'EMPLOYMENT', purpose: '은행' });
    expect(r.status).toBe(201);
    expect(r.body.number).toBe(`OG-${year}-0001`);
    expect(r.body.snapshot.organizationName).toBe('타사');
    expect((await other.get(`/hr/certificates/${certA}`)).status).toBe(404);
    expect((await other.get(`/hr/payroll/runs/${runId}`)).status).toBe(404);
    expect((await other.put(`/hr/payroll/payslips/${slipA}`, { items: [] })).status).toBe(404);
    expect((await other.get(`/hr/checklists/${checklistId}`)).status).toBe(404);
    expect((await other.get('/hr/payroll/runs')).body).toEqual([]);
    expect((await other.post('/hr/checklists', { userId: aId, kind: 'ONBOARDING', startDate: '2026-12-01' })).status).toBe(400);
    expect((await other.get(`/hr/me/payslips/${slipA}`)).status).toBe(404);
  });
});
