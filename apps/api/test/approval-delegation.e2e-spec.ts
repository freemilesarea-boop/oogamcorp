import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/**
 * 10단계: 결재 전결 규정(전결권자 지정) — 금액 구간별 최종 결재자, 결재선 자동 구성·자르기, 문서에 적용 규정 표시.
 * 조직: 경영지원(부서장=임원) ← 테크(부서장=팀장, 상위=경영지원) / 콘텐츠(부서장 없음)
 */
describe('Approval delegation rules (전결 규정)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let lead: Client;
  let emp: Client;
  let loner: Client;
  let ownerId: string;
  let execId: string;
  let leadId: string;
  const ruleIds: Record<string, string> = {};

  const steps = async (c: Client, id: string) => (await c.get(`/approvals/${id}`)).body.steps.map((s: { approver: { id: string } }) => s.approver.id);

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원', name: '임원' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원' });
    const lo = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '콘텐츠 사원' });
    execId = ex.id;
    leadId = l.id;
    const mgmt = await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '경영지원' } });
    await prisma.department.update({ where: { id: mgmt.id }, data: { managerId: execId } });
    await prisma.department.updateMany({ where: { organizationId: orgId, name: '테크' }, data: { managerId: leadId, parentId: mgmt.id } });
    await prisma.department.updateMany({ where: { organizationId: orgId, name: '콘텐츠' }, data: { managerId: null, parentId: null } });
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    loner = await login(app, lo.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('OWNER defines amount-tiered delegation rules (no explicit steps needed); others cannot', async () => {
    const tiers = [
      { key: 'lead', name: '지출 50만원 이하 팀장 전결', maxAmount: '500000.01', finalApprover: { kind: 'DEPT_HEAD' } },
      { key: 'exec', name: '지출 500만원 이하 임원 전결', minAmount: '500000.01', maxAmount: '5000000.01', finalApprover: { kind: 'ROLE', roleKey: 'EXECUTIVE' } },
      { key: 'ceo', name: '지출 500만원 초과 대표 결재', minAmount: '5000000.01', finalApprover: { kind: 'ROLE', roleKey: 'OWNER' } },
    ];
    expect((await emp.post('/approvals/settings/rules', { type: 'EXPENSE', ...tiers[0] })).status).toBe(403);
    expect((await lead.post('/approvals/settings/rules', { type: 'EXPENSE', ...tiers[0] })).status).toBe(403);
    for (const t of tiers) {
      const { key, ...body } = t;
      const res = await owner.post('/approvals/settings/rules', { type: 'EXPENSE', ...body });
      expect(res.status).toBe(201);
      expect(res.body.mode).toBe('DELEGATION');
      expect(res.body.steps).toEqual([]);
      ruleIds[key] = res.body.id;
    }
    const list = (await owner.get('/approvals/settings/rules')).body as { id: string; finalApprover: { kind: string; roleName: string | null } | null }[];
    expect(list.find((r) => r.id === ruleIds.exec)!.finalApprover).toMatchObject({ kind: 'ROLE', roleName: '경영진' });
    // 단계도 전결권자도 없으면 400, 없는 역할 400
    expect((await owner.post('/approvals/settings/rules', { type: 'EXPENSE', name: 'x' })).status).toBe(400);
    expect((await owner.post('/approvals/settings/rules', { type: 'EXPENSE', name: 'x', finalApprover: { kind: 'ROLE', roleKey: 'NOPE' } })).status).toBe(400);
  });

  it('≤ 500,000: submitted line is auto-built to the department head only (팀장 전결)', async () => {
    const res = await emp.post('/approvals', { type: 'EXPENSE', title: '소모품', content: '-', amount: '500000', approverIds: [], submit: true });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.steps.map((s: { approver: { id: string } }) => s.approver.id)).toEqual([leadId]);
    expect(res.body.rule.id).toBe(ruleIds.lead);
    expect(res.body.ruleSummary).toContain('지출 50만원 이하 팀장 전결');
    expect(res.body.ruleSummary).toContain('부서장(팀장)');
    // 팀장 승인으로 최종 승인
    const ok = await lead.post(`/approvals/${res.body.id}/approve`, {});
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe('APPROVED');
  });

  it('≤ 5,000,000: department chain up to the executive (임원 전결); executive heading the parent dept is not duplicated', async () => {
    const res = await emp.post('/approvals', { type: 'EXPENSE', title: '장비', content: '-', amount: '3000000', approverIds: [] });
    expect(res.status).toBe(201);
    expect(await steps(emp, res.body.id)).toEqual([leadId, execId]);
    expect(res.body.ruleSummary).toContain('경영진(임원)');
  });

  it('> 5,000,000 and missing amount go to the CEO (대표) with the full chain', async () => {
    const big = await emp.post('/approvals', { type: 'EXPENSE', title: '서버', content: '-', amount: '12000000', approverIds: [] });
    expect(big.status).toBe(201);
    expect(await steps(emp, big.body.id)).toEqual([leadId, execId, ownerId]);
    // 금액 미입력 → 상한 없는 구간(대표) — 낮은 전결로 처리되지 않는다
    const none = await emp.post('/approvals', { type: 'EXPENSE', title: '금액 미정', content: '-', approverIds: [] });
    expect(none.status).toBe(201);
    expect(none.body.rule.id).toBe(ruleIds.ceo);
    expect(await steps(emp, none.body.id)).toEqual([leadId, execId, ownerId]);
  });

  it('submitter who is the department head goes to the parent head', async () => {
    const res = await lead.post('/approvals', { type: 'EXPENSE', title: '팀 회식', content: '-', amount: '200000', approverIds: [] });
    expect(res.status).toBe(201);
    expect(await steps(lead, res.body.id)).toEqual([execId]);
  });

  it('no department head anywhere → escalates to the CEO and says so on the document', async () => {
    const res = await loner.post('/approvals', { type: 'EXPENSE', title: '도서', content: '-', amount: '30000', approverIds: [] });
    expect(res.status).toBe(201);
    expect(await steps(loner, res.body.id)).toEqual([ownerId]);
    expect(res.body.ruleSummary).toContain('대표');
    expect(res.body.ruleSummary).toContain('찾지 못해');
  });

  it('CEO submitting a small expense with no one above → 400 unless a manual line is given', async () => {
    // 대표는 경영지원 소속, 경영지원 부서장은 임원 → 임원이 전결 (대표보다 순위가 낮아도 부서장 전결 규정이면 부서장)
    const ok = await owner.post('/approvals', { type: 'EXPENSE', title: '대표 소액', content: '-', amount: '1000', approverIds: [] });
    expect(ok.status).toBe(201);
    expect(await steps(owner, ok.body.id)).toEqual([execId]);
    // 부서장이 없고 다른 대표도 없으면 결재선을 만들 수 없다
    await prisma.department.updateMany({ where: { organizationId: orgId, name: '경영지원' }, data: { managerId: null } });
    try {
      const bad = await owner.post('/approvals', { type: 'EXPENSE', title: '대표 소액2', content: '-', amount: '1000', approverIds: [] });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toContain('결재선을 만들 수 없습니다');
      const manual = await owner.post('/approvals', { type: 'EXPENSE', title: '대표 소액3', content: '-', amount: '1000', approverIds: [execId] });
      expect(manual.status).toBe(201);
      expect(await steps(owner, manual.body.id)).toEqual([execId]);
      expect(manual.body.ruleSummary).toContain('직접 지정한 결재선');
    } finally {
      await prisma.department.updateMany({ where: { organizationId: orgId, name: '경영지원' }, data: { managerId: execId } });
    }
  });

  it('manual line is trimmed after the final approver, or replaced when it lacks them', async () => {
    const trimmed = await emp.post('/approvals', { type: 'EXPENSE', title: '자르기', content: '-', amount: '3000000', approverIds: [leadId, execId, ownerId] });
    expect(trimmed.status).toBe(201);
    expect(await steps(emp, trimmed.body.id)).toEqual([leadId, execId]);
    const replaced = await emp.post('/approvals', { type: 'EXPENSE', title: '바꾸기', content: '-', amount: '100000', approverIds: [ownerId] });
    expect(replaced.status).toBe(201);
    expect(await steps(emp, replaced.body.id)).toEqual([leadId]);
  });

  it('changing the amount on a draft re-applies the rule; submit keeps the rule line', async () => {
    const d = await emp.post('/approvals', { type: 'EXPENSE', title: '변경', content: '-', amount: '100000', approverIds: [] });
    expect(await steps(emp, d.body.id)).toEqual([leadId]);
    const u = await emp.patch(`/approvals/${d.body.id}`, { amount: '9000000' });
    expect(u.status).toBe(200);
    expect(u.body.rule.id).toBe(ruleIds.ceo);
    expect(u.body.steps.map((s: { approver: { id: string } }) => s.approver.id)).toEqual([leadId, execId, ownerId]);
    const s = await emp.post(`/approvals/${d.body.id}/submit`, {});
    expect(s.status).toBe(201);
    expect(s.body.steps[0]).toMatchObject({ status: 'PENDING', approver: { id: leadId } });
  });

  it('submit re-applies a rule created after the draft was saved', async () => {
    const d = await emp.post('/approvals', { type: 'PURCHASE', title: '구매', content: '-', amount: '100000', approverIds: [ownerId] });
    expect(d.status).toBe(201);
    expect(d.body.rule).toBeNull();
    const r = await owner.post('/approvals/settings/rules', { type: 'PURCHASE', name: '구매 팀장 전결', maxAmount: '1000000', finalApprover: { kind: 'DEPT_HEAD' }, locked: true });
    expect(r.status).toBe(201);
    const s = await emp.post(`/approvals/${d.body.id}/submit`, {});
    expect(s.status).toBe(201);
    expect(s.body.steps.map((x: { approver: { id: string } }) => x.approver.id)).toEqual([leadId]);
    expect(s.body.rule.id).toBe(r.body.id);
    expect(s.body.ruleSummary).toContain('구매 팀장 전결');
  });

  it('without a matching rule the manual line is required and kept as is', async () => {
    const none = await emp.post('/approvals', { type: 'GENERAL', title: '일반', content: '-', approverIds: [] });
    expect(none.status).toBe(400);
    expect(none.body.message).toContain('결재자를 1명 이상');
    const ok = await emp.post('/approvals', { type: 'GENERAL', title: '일반', content: '-', approverIds: [ownerId, leadId] });
    expect(ok.status).toBe(201);
    expect(await steps(emp, ok.body.id)).toEqual([ownerId, leadId]);
    expect(ok.body.ruleSummary).toBeNull();
  });

  it('match preview returns the delegation line for the compose form', async () => {
    const m = await emp.get('/approvals/settings/match?type=EXPENSE&amount=3000000');
    expect(m.status).toBe(200);
    expect(m.body.rule).toMatchObject({ id: ruleIds.exec, mode: 'DELEGATION' });
    expect(m.body.approverIds).toEqual([leadId, execId]);
    expect(m.body.steps.map((s: { approver: { id: string } | null }) => s.approver?.id)).toEqual([leadId, execId]);
    expect(m.body.summary).toContain('임원 전결');
  });

  it('switching a rule back to explicit steps requires steps', async () => {
    expect((await owner.patch(`/approvals/settings/rules/${ruleIds.lead}`, { finalApprover: null })).status).toBe(400);
    const r = await owner.patch(`/approvals/settings/rules/${ruleIds.lead}`, { finalApprover: null, steps: [{ kind: 'DEPT_HEAD' }] });
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe('STEPS');
    expect(r.body.finalApprover).toBeNull();
  });
});
