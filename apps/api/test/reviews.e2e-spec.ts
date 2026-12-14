import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetConfigCache } from '../src/config/configuration';
import { addDaysYmd, kstToday } from '../src/modules/hr/hr-common';
import { ReviewsCronService } from '../src/modules/reviews/reviews-cron.service';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

describe('Performance reviews & feedback', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let mgr: Client;
  let emp1: Client;
  let emp2: Client;
  let emp3: Client;
  let emp4: Client;
  let other: Client;
  let guest: Client;
  let hrOnly: Client;
  let ownerId: string;
  let execId: string;
  let mgrId: string;
  let emp1Id: string;
  let emp2Id: string;
  let emp3Id: string;
  let emp4Id: string;
  let otherId: string;
  let techId: string;

  const fullSelf = {
    achievement: 4,
    highlights: '신규 서비스 출시를 이끌었습니다.',
    competencies: { 협업: 4, '문제 해결': 4, 책임감: 5, 커뮤니케이션: 3 },
  };
  const fullPeer = (n: number, text: string) => ({ achievement: n, highlights: text, strengths: `강점-${text}`, competencies: { 협업: n, '문제 해결': n, 책임감: n, 커뮤니케이션: n } });

  async function createCycle(body: object = {}) {
    const res = await exec.post('/reviews/cycles', { name: '2026 하반기 평가', type: 'HALF_YEARLY', periodStart: '2026-07-01', periodEnd: '2026-12-31', ...body });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  }
  async function advance(id: string, expected?: string) {
    const res = await exec.post(`/reviews/cycles/${id}/advance`);
    expect(res.status).toBe(200);
    if (expected) expect(res.body.status).toBe(expected);
    return res.body;
  }
  async function participantId(cycleId: string, userId: string) {
    return (await prisma.reviewParticipant.findUniqueOrThrow({ where: { cycleId_revieweeId: { cycleId, revieweeId: userId } } })).id;
  }

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원', name: '임원' });
    const m = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '팀장' });
    const e1 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '피평가자' });
    const e2 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '동료가' });
    const e3 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '동료나' });
    const e4 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '동료다' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '타팀' });
    const g = await createUser(orgId, 'GUEST');
    const h = await createUser(orgId, 'MANAGER', { departmentName: '경영지원', name: '인사담당' });
    await grantModule(orgId, h.id, 'reviews.manage');
    execId = ex.id;
    mgrId = m.id;
    emp1Id = e1.id;
    emp2Id = e2.id;
    emp3Id = e3.id;
    emp4Id = e4.id;
    otherId = o.id;
    techId = (await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '테크' } })).id;
    await prisma.department.update({ where: { id: techId }, data: { managerId: mgrId } });
    exec = await login(app, ex.email);
    mgr = await login(app, m.email);
    emp1 = await login(app, e1.email);
    emp2 = await login(app, e2.email);
    emp3 = await login(app, e3.email);
    emp4 = await login(app, e4.email);
    other = await login(app, o.email);
    guest = await login(app, g.email);
    hrOnly = await login(app, h.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('permissions: guests have no access, only reviews.manage can administer cycles', async () => {
    expect((await guest.get('/reviews/me')).status).toBe(403);
    expect((await guest.get('/reviews/feedback')).status).toBe(403);
    expect((await emp1.get('/reviews/me')).status).toBe(200);
    expect((await emp1.get('/reviews/cycles')).status).toBe(403);
    expect((await mgr.get('/reviews/cycles')).status).toBe(403);
    expect((await mgr.post('/reviews/cycles', { name: 'x', periodStart: '2026-01-01', periodEnd: '2026-03-31' })).status).toBe(403);
    expect((await exec.get('/reviews/cycles')).status).toBe(200);
    expect((await hrOnly.get('/reviews/cycles')).status).toBe(200);
    const roles = await prisma.rolePermission.findMany({ where: { permission: { key: 'reviews.results' } }, select: { role: { select: { key: true } } } });
    expect(roles.map((r) => r.role.key).sort()).toEqual(['EXECUTIVE', 'OWNER']);
    expect((await prisma.permission.findUniqueOrThrow({ where: { key: 'reviews.results' } })).sensitive).toBe(true);
  });

  it('templates: validation, and cycles snapshot the template', async () => {
    expect((await exec.post('/reviews/templates', { name: '빈 양식', sections: [{ title: 's', questions: [{ type: 'OKR', title: 'okr' }] }] })).status).toBe(400);
    const t = await exec.post('/reviews/templates', {
      name: '분기 양식',
      sections: [{ title: '성과', questions: [{ type: 'OKR', title: 'OKR' }, { id: 'score', type: 'RATING', title: '점수', required: true }, { id: 'memo', type: 'TEXT', title: '의견' }] }],
    });
    expect(t.status).toBe(201);
    const c = await createCycle({ name: '스냅샷 확인', templateId: t.body.id });
    const upd = await exec.put(`/reviews/templates/${t.body.id}`, { name: '분기 양식 v2', sections: [{ title: '바뀐 섹션', questions: [{ id: 'other', type: 'TEXT', title: '다른 질문' }] }] });
    expect(upd.status).toBe(200);
    const detail = await exec.get(`/reviews/cycles/${c.id}`);
    expect(detail.body.template.name).toBe('분기 양식');
    expect(detail.body.template.sections[0].questions.map((q: { id: string }) => q.id)).toEqual(expect.arrayContaining(['score', 'memo']));
    expect((await exec.del(`/reviews/cycles/${c.id}`)).status).toBe(200);
    const logs = await prisma.auditLog.findMany({ where: { entityId: { in: [t.body.id, c.id] } }, select: { action: true } });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['review.template.created', 'review.template.updated', 'review.cycle.created', 'review.cycle.deleted']));
  });

  describe('full flow', () => {
    let cycleId: string;
    let p1: string;

    it('generates participants with department-head reviewers; drafts are invisible to employees', async () => {
      cycleId = (await createCycle({ selfDueDate: addDaysYmd(kstToday(), 1) })).id;
      expect((await exec.post(`/reviews/cycles/${cycleId}/advance`)).status).toBe(400); // 대상자 없음
      const gen = await exec.post(`/reviews/cycles/${cycleId}/participants/generate`, { departmentIds: [techId] });
      expect(gen.status).toBe(200);
      expect(gen.body.added).toBe(5);
      p1 = await participantId(cycleId, emp1Id);
      const rows = (await exec.get(`/reviews/cycles/${cycleId}`)).body.participants as { reviewee: { id: string }; reviewer: { id: string } | null }[];
      expect(rows.find((r) => r.reviewee.id === emp1Id)?.reviewer?.id).toBe(mgrId);
      expect(rows.find((r) => r.reviewee.id === mgrId)?.reviewer).toBeNull();
      expect(rows.map((r) => r.reviewee.id)).not.toContain(otherId);
      // 준비 중 주기는 피평가자에게도 보이지 않는다
      expect((await emp1.get(`/reviews/participants/${p1}`)).status).toBe(404);
      expect((await emp1.get('/reviews/me')).body.mine).toHaveLength(0);
      // 정규 단계 진행 외 변경: 대상자 수동 추가·평가자 변경
      expect((await exec.patch(`/reviews/participants/${p1}/reviewer`, { reviewerId: emp1Id })).status).toBe(400);
    });

    it('self review: autosave draft, required check on submit, immutable after submit; strict access', async () => {
      const adv = await advance(cycleId, 'SELF');
      expect(adv.notified).toBe(5);
      const n = await prisma.notification.count({ where: { userId: emp1Id, title: { contains: '자기 평가가 시작' } } });
      expect(n).toBe(1);
      const me = (await emp1.get('/reviews/me')).body;
      expect(me.toWrite.find((t: { kind: string }) => t.kind === 'SELF')?.writable).toBe(true);

      expect((await emp1.put(`/reviews/participants/${p1}/reviews/self`, { answers: { achievement: 4 } })).status).toBe(200);
      expect((await emp1.put(`/reviews/participants/${p1}/reviews/self`, { answers: { achievement: 4 }, submit: true })).status).toBe(400);
      expect((await emp1.put(`/reviews/participants/${p1}/reviews/self`, { answers: { bogus: 1 } })).status).toBe(400);
      // 다른 직원은 남의 평가를 읽거나 쓸 수 없다
      expect((await emp2.get(`/reviews/participants/${p1}`)).status).toBe(404);
      expect((await other.get(`/reviews/participants/${p1}`)).status).toBe(404);
      expect((await emp2.put(`/reviews/participants/${p1}/reviews/self`, { answers: fullSelf })).status).toBe(404);
      expect((await emp2.put(`/reviews/participants/${p1}/reviews/manager`, { answers: {} })).status).toBe(404);
      // 매니저는 제출 전 자기 평가를 볼 수 없다
      expect((await mgr.get(`/reviews/participants/${p1}`)).body.self).toBeNull();
      const sub = await emp1.put(`/reviews/participants/${p1}/reviews/self`, { answers: fullSelf, submit: true });
      expect(sub.status).toBe(200);
      expect(sub.body.status).toBe('SUBMITTED');
      expect((await emp1.put(`/reviews/participants/${p1}/reviews/self`, { answers: fullSelf })).status).toBe(409);
      expect((await mgr.get(`/reviews/participants/${p1}`)).body.self.answers.highlights).toBe(fullSelf.highlights);
      // 매니저는 이 단계에서 매니저 평가를 쓸 수 없다
      expect((await mgr.put(`/reviews/participants/${p1}/reviews/manager`, { answers: {} })).status).toBe(409);
    });

    it('admin reminders (독촉) reach only pending writers', async () => {
      expect((await emp1.post(`/reviews/cycles/${cycleId}/remind`)).status).toBe(403);
      const r = await exec.post(`/reviews/cycles/${cycleId}/remind`);
      expect(r.status).toBe(200);
      expect(r.body.recipients).toBe(4); // emp1 은 제출함
      expect(await prisma.notification.count({ where: { userId: emp1Id, title: { startsWith: '[인사평가 독촉]' } } })).toBe(0);
    });

    it('peer nomination: reviewee proposes, manager approves, manager nominations auto-approved', async () => {
      expect((await emp1.post(`/reviews/participants/${p1}/peers`, { peerIds: [emp1Id] })).status).toBe(400);
      expect((await emp1.post(`/reviews/participants/${p1}/peers`, { peerIds: [mgrId] })).status).toBe(400);
      expect((await emp2.post(`/reviews/participants/${p1}/peers`, { peerIds: [emp3Id] })).status).toBe(404);
      const prop = await emp1.post(`/reviews/participants/${p1}/peers`, { peerIds: [emp2Id, emp3Id] });
      expect(prop.status).toBe(201);
      expect(await prisma.notification.count({ where: { userId: mgrId, title: { contains: '승인을 요청' } } })).toBe(1);
      const view = (await mgr.get(`/reviews/participants/${p1}`)).body;
      const noms = view.nominations as { id: string; status: string; peer: { id: string } }[];
      expect(noms.every((x) => x.status === 'PROPOSED')).toBe(true);
      // 피평가자는 승인할 수 없다
      expect((await emp1.post(`/reviews/nominations/${noms[0].id}/decide`, { approve: true })).status).toBe(403);
      for (const x of noms) expect((await mgr.post(`/reviews/nominations/${x.id}/decide`, { approve: true })).status).toBe(200);
      expect(await prisma.notification.count({ where: { userId: emp2Id, title: { contains: '동료 평가자로 지정' } } })).toBe(1);
      const byMgr = await mgr.post(`/reviews/participants/${p1}/peers`, { peerIds: [emp4Id] });
      expect(byMgr.status).toBe(201);
      expect(await prisma.reviewPeerNomination.count({ where: { participantId: p1, status: 'APPROVED' } })).toBe(3);
      const extra = [];
      for (let i = 0; i < 3; i++) extra.push(await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' }));
      expect((await mgr.post(`/reviews/participants/${p1}/peers`, { peerIds: extra.map((u) => u.id) })).status).toBe(400); // 5명 초과
    });

    it('peer reviews: peers only see the peer screen and their own review', async () => {
      // 동료 단계 전에는 작성 불가
      expect((await emp2.put(`/reviews/participants/${p1}/reviews/peer`, { answers: fullPeer(4, '가') })).status).toBe(409);
      await advance(cycleId, 'PEER');
      expect((await emp2.get(`/reviews/participants/${p1}`)).status).toBe(403);
      const pv = await emp2.get(`/reviews/participants/${p1}/peer`);
      expect(pv.status).toBe(200);
      expect(pv.body.reviewee.id).toBe(emp1Id);
      expect(pv.body).not.toHaveProperty('self');
      expect((await other.get(`/reviews/participants/${p1}/peer`)).status).toBe(404);
      expect((await emp2.put(`/reviews/participants/${p1}/reviews/peer`, { answers: fullPeer(4, '협업이 좋음'), submit: true })).status).toBe(200);
      expect((await emp3.put(`/reviews/participants/${p1}/reviews/peer`, { answers: fullPeer(5, '책임감 최고'), submit: true })).status).toBe(200);
      expect((await emp4.put(`/reviews/participants/${p1}/reviews/peer`, { answers: fullPeer(3, '꼼꼼함'), submit: true })).status).toBe(200);
      // 다른 동료의 평가는 볼 수 없다
      expect(JSON.stringify((await emp2.get(`/reviews/participants/${p1}/peer`)).body)).not.toContain('책임감 최고');
      // 매니저는 작성자와 함께 본다
      const mv = (await mgr.get(`/reviews/participants/${p1}`)).body;
      expect(mv.peers.map((r: { author: { id: string } }) => r.author.id).sort()).toEqual([emp2Id, emp3Id, emp4Id].sort());
    });

    it('reviewee never receives peer identities', async () => {
      const body = (await emp1.get(`/reviews/participants/${p1}`)).body;
      const json = JSON.stringify(body);
      expect(body).not.toHaveProperty('peers');
      expect(body).not.toHaveProperty('nominations');
      // 매니저가 지명한 동료는 이름·id 모두 없음
      expect(json).not.toContain(emp4Id);
      expect(json).not.toContain('동료다');
      // 본인이 지명한 사람은 보이되 제출 여부는 없다
      expect(body.myNominations.map((n: { peer: { id: string } }) => n.peer.id).sort()).toEqual([emp2Id, emp3Id].sort());
      expect(body.myNominations[0]).not.toHaveProperty('submitted');
      expect(body.peerSummary).toBeNull();
    });

    it('manager review requires an overall rating; results are hidden until release', async () => {
      await advance(cycleId, 'MANAGER');
      expect((await emp1.put(`/reviews/participants/${p1}/reviews/self`, { answers: fullSelf })).status).toBe(409);
      expect((await mgr.put(`/reviews/participants/${p1}/reviews/manager`, { answers: fullPeer(3, '기대 충족'), submit: true })).status).toBe(400);
      expect((await mgr.put(`/reviews/participants/${p1}/reviews/manager`, { answers: fullPeer(3, '기대 충족'), overallRating: 3, submit: true })).status).toBe(200);
      const b = (await emp1.get(`/reviews/participants/${p1}`)).body;
      expect(b.manager).toBeNull();
      expect(b.finalRating).toBeNull();
    });

    it('calibration: reviews.results required, reason required, audit-logged, no self-calibration', async () => {
      await advance(cycleId, 'CALIBRATION');
      expect((await mgr.get(`/reviews/cycles/${cycleId}/calibration`)).status).toBe(403);
      expect((await hrOnly.get(`/reviews/cycles/${cycleId}/calibration`)).status).toBe(403);
      // reviews.manage 만 있으면 진행 현황은 보이지만 등급은 없다
      const hrView = (await hrOnly.get(`/reviews/cycles/${cycleId}`)).body;
      expect(hrView.canSeeRatings).toBe(false);
      expect(hrView.participants.find((r: { id: string }) => r.id === p1).managerRating).toBeUndefined();
      expect((await hrOnly.get(`/reviews/participants/${p1}`)).body.manager.overallRating).toBeNull();

      const cal = await exec.get(`/reviews/cycles/${cycleId}/calibration`);
      expect(cal.status).toBe(200);
      const row = cal.body.rows.find((r: { id: string }) => r.id === p1);
      expect(row.managerRating).toBe(3);
      expect(cal.body.distribution.overall.counts[2]).toBe(1);
      expect(cal.body.distribution.departments[0].department).toBe('테크');

      expect((await exec.patch(`/reviews/participants/${p1}/calibrate`, { finalRating: 4 })).status).toBe(400);
      expect((await hrOnly.patch(`/reviews/participants/${p1}/calibrate`, { finalRating: 4, reason: '상향' })).status).toBe(403);
      const ok = await exec.patch(`/reviews/participants/${p1}/calibrate`, { finalRating: 4, reason: '프로젝트 기여 반영' });
      expect(ok.status).toBe(200);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'review.calibrated', entityId: p1 } });
      expect(log.actorId).toBe(execId);
      expect(log.metadata).toMatchObject({ from: 3, to: 4, reason: '프로젝트 기여 반영' });
      // 본인 등급 보정 금지 (exec 를 대상자로 추가해 확인)
      await prisma.reviewParticipant.create({ data: { organizationId: orgId, cycleId, revieweeId: execId, reviewerId: ownerId, departmentName: '경영지원' } });
      const pe = await participantId(cycleId, execId);
      expect((await exec.patch(`/reviews/participants/${pe}/calibrate`, { finalRating: 5, reason: '셀프' })).status).toBe(403);
    });

    it('release: reviewee sees final rating, manager review and anonymized peer summary, then acknowledges', async () => {
      await advance(cycleId, 'RELEASED');
      expect(await prisma.notification.count({ where: { userId: emp1Id, link: `/admin/reviews/participants/${p1}`, title: { contains: '결과가 공개' } } })).toBe(1);
      const b = (await emp1.get(`/reviews/participants/${p1}`)).body;
      expect(b.finalRating).toBe(4);
      expect(b.manager.overallRating).toBe(3);
      expect(b).not.toHaveProperty('calibrationReason');
      expect(b.peerSummary.mode).toBe('AGGREGATED');
      expect(b.peerSummary.responded).toBe(3);
      expect(b.peerSummary.ratings.find((r: { questionId: string }) => r.questionId === 'achievement').average).toBe(4);
      const json = JSON.stringify(b.peerSummary);
      for (const id of [emp2Id, emp3Id, emp4Id]) expect(json).not.toContain(id);
      expect(json).not.toMatch(/동료[가나다]/);
      expect(JSON.stringify(b)).not.toContain(emp4Id);
      // 확인
      expect((await mgr.post(`/reviews/participants/${p1}/acknowledge`, {})).status).toBe(403);
      expect((await emp1.post(`/reviews/participants/${p1}/acknowledge`, { comment: '감사합니다' })).status).toBe(200);
      expect((await emp1.post(`/reviews/participants/${p1}/acknowledge`, {})).status).toBe(409);
      expect(await prisma.notification.count({ where: { userId: mgrId, title: { contains: '결과를 확인' } } })).toBe(1);
      expect((await mgr.get(`/reviews/participants/${p1}`)).body.finalRating).toBe(4);
    });

    it('an admin who is also a reviewee is treated as a reviewee (no peer identities)', async () => {
      const pe = await participantId(cycleId, execId);
      await prisma.reviewPeerNomination.create({ data: { participantId: pe, peerId: emp2Id, nominatedById: ownerId, status: 'APPROVED' } });
      const b = (await exec.get(`/reviews/participants/${pe}`)).body;
      expect(b.viewer.admin).toBe(false);
      expect(b).not.toHaveProperty('nominations');
      expect(JSON.stringify(b)).not.toContain(emp2Id);
    });

    it('export: XLSX for reviews.results only, audit-logged', async () => {
      expect((await emp1.get(`/reviews/cycles/${cycleId}/export`)).status).toBe(403);
      expect((await hrOnly.get(`/reviews/cycles/${cycleId}/export`)).status).toBe(403);
      const res = await exec.get(`/reviews/cycles/${cycleId}/export`).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect(await prisma.auditLog.count({ where: { action: 'review.cycle.exported', entityId: cycleId } })).toBe(1);
    });
  });

  describe('small peer groups', () => {
    it('hides peer summary under 3 responses unless the cycle allows unattributed text', async () => {
      const c = await createCycle({ name: '소규모', calibrationEnabled: false });
      await exec.post(`/reviews/cycles/${c.id}/participants`, { userId: emp1Id });
      const p = await participantId(c.id, emp1Id);
      await advance(c.id, 'SELF');
      await mgr.post(`/reviews/participants/${p}/peers`, { peerIds: [emp2Id] });
      await advance(c.id, 'PEER');
      expect((await emp2.put(`/reviews/participants/${p}/reviews/peer`, { answers: fullPeer(2, '유일한 의견'), submit: true })).status).toBe(200);
      await advance(c.id, 'MANAGER');
      await mgr.put(`/reviews/participants/${p}/reviews/manager`, { answers: fullPeer(4, 'm'), overallRating: 4, submit: true });
      const rel = await advance(c.id, 'RELEASED'); // 보정 단계 건너뜀
      expect(rel.status).toBe('RELEASED');
      let b = (await emp1.get(`/reviews/participants/${p}`)).body;
      expect(b.finalRating).toBe(4); // 보정이 없으면 매니저 등급
      expect(b.peerSummary.mode).toBe('HIDDEN');
      expect(JSON.stringify(b)).not.toContain('유일한 의견');
      expect((await exec.patch(`/reviews/cycles/${c.id}`, { showPeerTextWhenFew: true })).status).toBe(200);
      b = (await emp1.get(`/reviews/participants/${p}`)).body;
      expect(b.peerSummary.mode).toBe('TEXT_ONLY');
      expect(b.peerSummary.ratings).toEqual([]);
      expect(JSON.stringify(b.peerSummary)).toContain('유일한 의견');
      expect(JSON.stringify(b)).not.toContain(emp2Id);
      // 시작된 주기는 구조 변경 불가
      expect((await exec.patch(`/reviews/cycles/${c.id}`, { peerEnabled: false })).status).toBe(409);
    });
  });

  it('cron: secret required; deadline reminder once per stage (idempotent)', async () => {
    const cron = (secret?: string) => {
      const req = request(app.getHttpServer()).get('/api/v1/reviews/cron');
      return secret ? req.set('Authorization', `Bearer ${secret}`) : req;
    };
    delete process.env.CRON_SECRET;
    resetConfigCache();
    expect((await cron()).status).toBe(404);
    process.env.CRON_SECRET = 'review-secret';
    resetConfigCache();
    expect((await cron('wrong')).status).toBe(401);

    const c = await createCycle({ name: '마감 임박 주기', peerEnabled: false, selfDueDate: addDaysYmd(kstToday(), 2) });
    await exec.post(`/reviews/cycles/${c.id}/participants`, { userId: emp3Id });
    await exec.post(`/reviews/cycles/${c.id}/participants`, { userId: otherId });
    await advance(c.id, 'SELF');
    const p3 = await participantId(c.id, emp3Id);
    await emp3.put(`/reviews/participants/${p3}/reviews/self`, { answers: fullSelf, submit: true });

    const first = await cron('review-secret');
    expect(first.status).toBe(200);
    const svc = app.get(ReviewsCronService);
    await Promise.all([svc.run(), svc.run()]);
    await svc.run();
    const reminders = await prisma.notification.findMany({ where: { entityId: c.id, title: { startsWith: '[인사평가 마감 임박]' } }, select: { userId: true } });
    expect(reminders.map((r) => r.userId)).toEqual([otherId]);
    expect(await prisma.reviewReminder.count({ where: { cycleId: c.id } })).toBe(2); // START + DUE
    // 단계 시작 알림도 한 번만
    expect(await prisma.notification.count({ where: { entityId: c.id, title: { contains: '자기 평가가 시작' } } })).toBe(2);
    delete process.env.CRON_SECRET;
    resetConfigCache();
  });

  describe('continuous feedback', () => {
    it('public praise is visible to everyone; private feedback only to the recipient and their manager', async () => {
      expect((await emp1.post('/reviews/feedback', { toId: emp1Id, kind: 'PRAISE', body: '나에게' })).status).toBe(400);
      const praise = await emp1.post('/reviews/feedback', { toId: emp2Id, kind: 'PRAISE', body: '발표 최고였어요' });
      expect(praise.status).toBe(201);
      const priv = await emp1.post('/reviews/feedback', { toId: emp2Id, kind: 'FEEDBACK', body: '회의록 공유가 늦어요' });
      expect(priv.status).toBe(201);
      const pub = (await other.get('/reviews/feedback?box=public')).body.items.map((i: { body: string }) => i.body);
      expect(pub).toContain('발표 최고였어요');
      expect(pub).not.toContain('회의록 공유가 늦어요');
      expect((await emp2.get('/reviews/feedback?box=received')).body.items.map((i: { body: string }) => i.body)).toEqual(expect.arrayContaining(['발표 최고였어요', '회의록 공유가 늦어요']));
      expect((await mgr.get('/reviews/feedback?box=team')).body.items.map((i: { body: string }) => i.body)).toContain('회의록 공유가 늦어요');
      expect((await other.get('/reviews/feedback?box=team')).body.items).toHaveLength(0);
      expect(JSON.stringify((await exec.get('/reviews/feedback?box=team')).body)).not.toContain('회의록');
      expect((await emp2.del(`/reviews/feedback/${priv.body.id}`)).status).toBe(403);
      expect((await emp1.del(`/reviews/feedback/${priv.body.id}`)).status).toBe(200);
      expect(await prisma.notification.count({ where: { userId: emp2Id, title: { contains: '칭찬을 보냈습니다' } } })).toBe(1);
    });

    it('feedback requests can be answered once or declined', async () => {
      const r = await emp2.post('/reviews/feedback/requests', { recipientIds: [emp1Id, emp3Id], message: '이번 프로젝트 피드백 부탁해요' });
      expect(r.status).toBe(201);
      expect(r.body.requested).toBe(2);
      expect((await emp2.post('/reviews/feedback/requests', { recipientIds: [emp1Id] })).body.alreadyOpen).toBe(1);
      const inc = (await emp1.get('/reviews/feedback/requests')).body.incoming;
      expect(inc).toHaveLength(1);
      expect((await emp3.post('/reviews/feedback', { toId: emp2Id, kind: 'FEEDBACK', body: 'x', requestId: inc[0].id })).status).toBe(409);
      expect((await emp1.post('/reviews/feedback', { toId: emp2Id, kind: 'FEEDBACK', body: '정리가 깔끔했어요', requestId: inc[0].id })).status).toBe(201);
      expect((await emp1.post('/reviews/feedback', { toId: emp2Id, kind: 'FEEDBACK', body: '두 번', requestId: inc[0].id })).status).toBe(409);
      const inc3 = (await emp3.get('/reviews/feedback/requests')).body.incoming;
      expect((await emp3.post(`/reviews/feedback/requests/${inc3[0].id}/decline`)).status).toBe(200);
      const out = (await emp2.get('/reviews/feedback/requests')).body.outgoing.map((o: { status: string }) => o.status).sort();
      expect(out).toEqual(['ANSWERED', 'DECLINED']);
    });
  });

  describe('1:1 notes', () => {
    it('only manager and direct report can create and see them (not HR, not owner)', async () => {
      const partners = (await emp1.get('/reviews/one-on-ones/partners')).body;
      expect(partners.map((p: { id: string; role: string }) => [p.id, p.role])).toEqual([[mgrId, 'MANAGER']]);
      expect((await mgr.get('/reviews/one-on-ones/partners')).body.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([emp1Id, emp2Id]));
      expect((await emp1.post('/reviews/one-on-ones', { partnerId: emp2Id, meetingDate: '2026-12-15' })).status).toBe(403);
      const m = await mgr.post('/reviews/one-on-ones', { partnerId: emp1Id, meetingDate: '2026-12-15', agenda: '하반기 회고' });
      expect(m.status).toBe(201);
      expect(m.body.manager.id).toBe(mgrId);
      const id = m.body.id;
      expect((await emp1.patch(`/reviews/one-on-ones/${id}`, { notes: '다음 분기 목표 합의' })).status).toBe(200);
      expect((await mgr.get(`/reviews/one-on-ones/${id}`)).body.notes).toBe('다음 분기 목표 합의');
      for (const c of [emp2, owner, exec, hrOnly]) expect((await c.get(`/reviews/one-on-ones/${id}`)).status).toBe(404);
      expect((await owner.patch(`/reviews/one-on-ones/${id}`, { notes: 'x' })).status).toBe(404);
      expect((await owner.get('/reviews/one-on-ones')).body).toHaveLength(0);
      expect((await emp1.get('/reviews/one-on-ones')).body).toHaveLength(1);
    });
  });
});
