import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 7단계: 결재 양식 템플릿 · 전결 규정 · 근태 승인 대기 연결 */
describe('Approvals phase 7 (templates, delegation rules, attendance link)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let lead: Client;
  let emp: Client;
  let other: Client;
  let ownerId: string;
  let execId: string;
  let execOlderId: string;
  let leadId: string;
  let empId: string;
  let otherId: string;
  let techId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원', name: '임원' });
    const exOld = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원', name: '고참 임원' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '타팀' });
    execId = ex.id;
    execOlderId = exOld.id;
    leadId = l.id;
    empId = e.id;
    otherId = o.id;
    // 역할 결재자는 가장 먼저 입사한 활성 구성원 → 고참 임원
    await prisma.membership.updateMany({ where: { userId: execId }, data: { hireDate: new Date('2021-03-01T00:00:00Z') } });
    await prisma.membership.updateMany({ where: { userId: execOlderId }, data: { hireDate: new Date('2018-01-02T00:00:00Z') } });
    const tech = await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '테크' } });
    techId = tech.id;
    await prisma.department.update({ where: { id: tech.id }, data: { managerId: leadId } });
    exec = await login(app, ex.email);
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    other = await login(app, o.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  // ───────────── 결재 양식 ─────────────
  describe('templates', () => {
    let templateId: string;

    it('only approvals.manage can create/edit; requesters see active templates', async () => {
      const body = { name: '물품 구매 품의', type: 'PURCHASE', description: '사무용품·장비 구매', titleTemplate: '[구매] ', bodyTemplate: '1. 구매 목적\n2. 품목·수량\n3. 견적', amountRequired: true, defaultApproverIds: [leadId] };
      expect((await emp.post('/approvals/settings/templates', body)).status).toBe(403);
      expect((await lead.post('/approvals/settings/templates', body)).status).toBe(403);
      const res = await exec.post('/approvals/settings/templates', body);
      expect(res.status).toBe(201);
      expect(res.body.bodyTemplate).toContain('구매 목적');
      expect(res.body.defaultApproverIds).toEqual([leadId]);
      templateId = res.body.id;
      // 같은 이름 중복 409
      expect((await exec.post('/approvals/settings/templates', body)).status).toBe(409);
      // 비활성 사용자/타 조직 사용자는 기본 결재선 불가
      expect((await exec.post('/approvals/settings/templates', { name: 'x', defaultApproverIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(400);

      const list = await emp.get('/approvals/settings/templates');
      expect(list.status).toBe(200);
      expect(list.body.map((t: { id: string }) => t.id)).toContain(templateId);
      expect((await emp.get('/approvals/settings/templates?includeInactive=true')).status).toBe(403);
      expect((await emp.patch(`/approvals/settings/templates/${templateId}`, { name: 'hack' })).status).toBe(403);
      // OWNER 는 모든 권한
      const upd = await owner.patch(`/approvals/settings/templates/${templateId}`, { description: '구매 요청 양식' });
      expect(upd.status).toBe(200);
      expect(upd.body.description).toBe('구매 요청 양식');
    });

    it('amount-required template enforces amount on create', async () => {
      const noAmount = await emp.post('/approvals', { templateId, type: 'PURCHASE', title: '[구매] 모니터', content: '...', approverIds: [leadId] });
      expect(noAmount.status).toBe(400);
      const ok = await emp.post('/approvals', { templateId, type: 'PURCHASE', title: '[구매] 모니터', content: '...', amount: '350000', approverIds: [leadId] });
      expect(ok.status).toBe(201);
      expect(ok.body.template).toEqual({ id: templateId, name: '물품 구매 품의' });
      // 수정으로 금액을 지우면 거절
      expect((await emp.patch(`/approvals/${ok.body.id}`, { amount: null, version: ok.body.version })).status).toBe(400);
    });

    it('disabled templates are hidden and cannot be used', async () => {
      const off = await exec.patch(`/approvals/settings/templates/${templateId}`, { isActive: false });
      expect(off.status).toBe(200);
      expect((await emp.get('/approvals/settings/templates')).body.map((t: { id: string }) => t.id)).not.toContain(templateId);
      const all = await exec.get('/approvals/settings/templates?includeInactive=true');
      expect(all.body.map((t: { id: string }) => t.id)).toContain(templateId);
      const res = await emp.post('/approvals', { templateId, type: 'PURCHASE', title: 't', content: 'c', amount: '1', approverIds: [leadId] });
      expect(res.status).toBe(400);
      expect(await prisma.auditLog.count({ where: { action: 'approval.template.disabled', entityId: templateId } })).toBe(1);
    });
  });

  // ───────────── 전결 규정 ─────────────
  describe('delegation rules', () => {
    const ids: Record<string, string> = {};
    const match = (c: Client, type: string, amount?: string) => c.get(`/approvals/settings/match?type=${type}${amount !== undefined ? `&amount=${amount}` : ''}`);

    it('only approvals.manage can manage rules; validates input', async () => {
      expect((await emp.get('/approvals/settings/rules')).status).toBe(403);
      expect((await lead.post('/approvals/settings/rules', { name: 'x', type: 'EXPENSE', steps: [{ kind: 'DEPT_HEAD' }] })).status).toBe(403);
      expect((await exec.post('/approvals/settings/rules', { name: 'x', type: 'EXPENSE', minAmount: '100', maxAmount: '100', steps: [{ kind: 'DEPT_HEAD' }] })).status).toBe(400);
      expect((await exec.post('/approvals/settings/rules', { name: 'x', type: 'EXPENSE', steps: [] })).status).toBe(400);
      expect((await exec.post('/approvals/settings/rules', { name: 'x', type: 'EXPENSE', steps: [{ kind: 'ROLE', roleKey: 'NOPE' }] })).status).toBe(400);
      expect((await exec.post('/approvals/settings/rules', { name: 'x', type: 'EXPENSE', steps: [{ kind: 'USER' }] })).status).toBe(400);
      expect((await exec.post('/approvals/settings/rules', { name: 'x', type: 'EXPENSE', departmentId: '00000000-0000-4000-8000-000000000000', steps: [{ kind: 'DEPT_HEAD' }] })).status).toBe(400);
    });

    it('creates EXPENSE rules (general / amount bands / department-specific locked)', async () => {
      const mk = async (key: string, body: object) => {
        const r = await exec.post('/approvals/settings/rules', body);
        expect(r.status).toBe(201);
        ids[key] = r.body.id;
        return r.body;
      };
      await mk('general', { name: '지출 기본', type: 'EXPENSE', steps: [{ kind: 'DEPT_HEAD' }], priority: 1 });
      await mk('small', { name: '지출 100만원 미만', type: 'EXPENSE', maxAmount: '1000000', steps: [{ kind: 'DEPT_HEAD' }] });
      const big = await mk('big', {
        name: '지출 100만원 이상', type: 'EXPENSE', minAmount: '1000000',
        steps: [{ kind: 'DEPT_HEAD' }, { kind: 'ROLE', roleKey: 'EXECUTIVE' }, { kind: 'ROLE', roleKey: 'OWNER' }],
      });
      expect(big.steps.map((s: { kind: string }) => s.kind)).toEqual(['DEPT_HEAD', 'ROLE', 'ROLE']);
      expect(big.steps[1].roleName).toBeTruthy();
      await mk('tech', { name: '테크 500만원 이상', type: 'EXPENSE', minAmount: '5000000', departmentId: techId, steps: [{ kind: 'USER', userId: execId }], locked: true });
      const list = await exec.get('/approvals/settings/rules');
      expect(list.status).toBe(200);
      expect(list.body).toHaveLength(4);
      expect(list.body.find((r: { id: string }) => r.id === ids.tech).department.name).toBe('테크');
    });

    it('matches amount boundaries (min inclusive, max exclusive) and prefers specific rules', async () => {
      expect((await match(emp, 'EXPENSE', '999999.99')).body.rule.id).toBe(ids.small);
      expect((await match(emp, 'EXPENSE', '1000000')).body.rule.id).toBe(ids.big);
      expect((await match(emp, 'EXPENSE', '4999999.99')).body.rule.id).toBe(ids.big);
      expect((await match(emp, 'EXPENSE', '5000000')).body.rule.id).toBe(ids.tech);
      // 다른 부서는 부서 한정 규정이 적용되지 않음
      expect((await match(other, 'EXPENSE', '5000000')).body.rule.id).toBe(ids.big);
      // 금액 미입력은 0원 → 상한 규정(구간 있음)이 구간 없는 기본 규정보다 우선
      expect((await match(emp, 'EXPENSE')).body.rule.id).toBe(ids.small);
      // 종류가 다르면 규정 없음
      const none = await match(emp, 'GENERAL', '100');
      expect(none.status).toBe(200);
      expect(none.body.rule).toBeNull();
      expect(none.body.approverIds).toEqual([]);
      // 비활성 규정은 무시 → 기본 규정
      await exec.patch(`/approvals/settings/rules/${ids.small}`, { isActive: false });
      expect((await match(emp, 'EXPENSE', '10')).body.rule.id).toBe(ids.general);
      await exec.patch(`/approvals/settings/rules/${ids.small}`, { isActive: true });
    });

    it('priority breaks ties between equally specific rules', async () => {
      const a = await exec.post('/approvals/settings/rules', { name: '구매 B', type: 'PURCHASE', steps: [{ kind: 'USER', userId: execId }], priority: 50 });
      const b = await exec.post('/approvals/settings/rules', { name: '구매 A', type: 'PURCHASE', steps: [{ kind: 'USER', userId: ownerId }], priority: 10 });
      expect((await match(emp, 'PURCHASE', '1')).body.rule.id).toBe(b.body.id);
      await exec.patch(`/approvals/settings/rules/${a.body.id}`, { priority: 5 });
      expect((await match(emp, 'PURCHASE', '1')).body.rule.id).toBe(a.body.id);
      expect((await exec.del(`/approvals/settings/rules/${a.body.id}`)).status).toBe(200);
      expect((await exec.del(`/approvals/settings/rules/${b.body.id}`)).status).toBe(200);
      expect((await exec.del(`/approvals/settings/rules/${b.body.id}`)).status).toBe(404);
    });

    it('resolves department head and role (earliest-joined active member) deterministically', async () => {
      const r = await match(emp, 'EXPENSE', '2000000');
      expect(r.body.rule.name).toBe('지출 100만원 이상');
      expect(r.body.approverIds).toEqual([leadId, execOlderId, ownerId]);
      expect(r.body.steps[0].approver.name).toBe('팀장');
      // 고참 임원이 퇴사하면 다음 임원
      await prisma.membership.updateMany({ where: { userId: execOlderId }, data: { employmentStatus: 'RESIGNED' } });
      expect((await match(emp, 'EXPENSE', '2000000')).body.approverIds).toEqual([leadId, execId, ownerId]);
      await prisma.membership.updateMany({ where: { userId: execOlderId }, data: { employmentStatus: 'ACTIVE' } });
      // 부서장이 없는 부서(콘텐츠)는 부서장 단계를 건너뜀
      const o = await match(other, 'EXPENSE', '2000000');
      expect(o.body.approverIds).toEqual([execOlderId, ownerId]);
      expect(o.body.steps[0].skipped).toBe('unresolved');
    });

    it('excludes the requester and dedupes', async () => {
      // 팀장 본인이 기안: 자기 부서장 단계는 건너뜀(상위 부서 없음)
      const l = await match(lead, 'EXPENSE', '2000000');
      expect(l.body.approverIds).toEqual([execOlderId, ownerId]);
      // 고참 임원 본인이 기안: EXECUTIVE 역할은 다른 임원으로
      const x = await (await login(app, (await prisma.user.findUniqueOrThrow({ where: { id: execOlderId } })).email)).get('/approvals/settings/match?type=EXPENSE&amount=2000000');
      expect(x.body.approverIds).not.toContain(execOlderId);
      expect(x.body.approverIds).toContain(execId);
      // 특정 사용자 단계가 기안자 본인이면 건너뛰고, 중복은 한 번만
      const c = await exec.post('/approvals/settings/rules', {
        name: '계약', type: 'CONTRACT', steps: [{ kind: 'USER', userId: empId }, { kind: 'DEPT_HEAD' }, { kind: 'USER', userId: leadId }, { kind: 'ROLE', roleKey: 'OWNER' }],
      });
      expect(c.status).toBe(201);
      const m = await match(emp, 'CONTRACT', '1');
      expect(m.body.approverIds).toEqual([leadId, ownerId]);
      expect(m.body.steps.map((s: { skipped?: string }) => s.skipped ?? null)).toEqual(['requester', null, 'duplicate', null]);
      // 서버도 기안자를 결재선에 넣을 수 없음
      expect((await emp.post('/approvals', { type: 'CONTRACT', title: 't', content: 'c', approverIds: [empId] })).status).toBe(400);
    });

    it('locked rule is enforced on create, update and submit', async () => {
      // 테크 500만원 이상: 잠김 → 결재선은 [임원]
      const bad = await emp.post('/approvals', { type: 'EXPENSE', title: '서버 구매', content: 'c', amount: '6000000', approverIds: [leadId] });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toContain('테크 500만원 이상');
      const ok = await emp.post('/approvals', { type: 'EXPENSE', title: '서버 구매', content: 'c', amount: '6000000', approverIds: [execId] });
      expect(ok.status).toBe(201);
      expect(ok.body.rule).toEqual({ id: ids.tech, name: '테크 500만원 이상', locked: true });
      // 잠기지 않은 규정은 결재선을 바꿔도 됨 (규정은 기록)
      const free = await emp.post('/approvals', { type: 'EXPENSE', title: '간식', content: 'c', amount: '50000', approverIds: [otherId] });
      expect(free.status).toBe(201);
      expect(free.body.rule.id).toBe(ids.small);
      // 수정으로 잠긴 구간에 들어가면 결재선도 맞춰야 함
      expect((await emp.patch(`/approvals/${free.body.id}`, { amount: '7000000', version: free.body.version })).status).toBe(400);
      // 작성 후 규정이 잠기면 상신 시 재검증
      expect((await exec.patch(`/approvals/settings/rules/${ids.small}`, { locked: true })).status).toBe(200);
      const sub = await emp.post(`/approvals/${free.body.id}/submit`, {});
      expect(sub.status).toBe(400);
      const fix = await emp.patch(`/approvals/${free.body.id}`, { approverIds: [leadId], version: free.body.version });
      expect(fix.status).toBe(200);
      const sub2 = await emp.post(`/approvals/${free.body.id}/submit`, { version: fix.body.version });
      expect(sub2.status).toBe(201);
      expect(sub2.body.status).toBe('PENDING');
      // 잠긴 규정 결재선이 비어 버리면(해석 불가) 강제하지 않음 — 콘텐츠 부서 소액
      const o = await other.post('/approvals', { type: 'EXPENSE', title: '소액', content: 'c', amount: '100', approverIds: [execId] });
      expect(o.status).toBe(201);
      await exec.patch(`/approvals/settings/rules/${ids.small}`, { locked: false });
    });
  });

  // ───────────── 근태 승인 대기 ─────────────
  describe('attendance pending in approvals summary', () => {
    it('shows pending leave / corrections the user can decide', async () => {
      const before = await lead.get('/approvals/summary');
      expect(before.status).toBe(200);
      expect(before.body.attendance).toEqual({ leave: 0, corrections: 0, total: 0 });
      await prisma.leaveRequest.create({
        data: { organizationId: orgId, userId: empId, type: 'ANNUAL', startDate: new Date('2027-01-05T00:00:00Z'), endDate: new Date('2027-01-05T00:00:00Z'), days: 1 },
      });
      await prisma.attendanceCorrection.create({
        data: { organizationId: orgId, userId: empId, workDate: new Date('2026-12-01T00:00:00Z'), reason: '퇴근 누락' },
      });
      const s = await lead.get('/approvals/summary');
      expect(s.body.attendance).toEqual({ leave: 1, corrections: 1, total: 2 });
      // 다른 부서 직원·본인은 결정할 수 없음
      expect((await other.get('/approvals/summary')).body.attendance.total).toBe(0);
      expect((await emp.get('/approvals/summary')).body.attendance.total).toBe(0);
      // 경영진(attendance.manage)은 전 직원
      expect((await exec.get('/approvals/summary')).body.attendance.total).toBe(2);
      // 대시보드 결재 통계에도 포함
      const d = await lead.get('/dashboard');
      expect(d.body.approvals.attendanceCount).toBe(2);
    });
  });
});
