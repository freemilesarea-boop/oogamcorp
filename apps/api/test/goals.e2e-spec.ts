import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetConfigCache } from '../src/config/configuration';
import { GoalsReminderService, kstWeekStart } from '../src/modules/goals/goals-reminder.service';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

describe('Goals (OKR)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let lead: Client;
  let emp: Client;
  let other: Client;
  let guest: Client;
  let empId: string;
  let otherId: string;
  let techId: string;
  let contentId: string;
  let cycleId: string;
  let companyId: string;
  let companyKrId: string;
  let teamId: string;
  let personalId: string;
  let personalKrId: string;
  let privateId: string;
  let teamVisId: string;

  const cron = (secret?: string) => {
    const r = request(app.getHttpServer()).get('/api/v1/goals/cron');
    return secret ? r.set('Authorization', `Bearer ${secret}`) : r;
  };

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '테크팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '테크사원' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '콘텐츠사원' });
    const g = await createUser(orgId, 'GUEST', { name: '게스트' });
    empId = e.id;
    otherId = o.id;
    techId = (await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '테크' } })).id;
    contentId = (await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '콘텐츠' } })).id;
    exec = await login(app, ex.email);
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    other = await login(app, o.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('cycles & creation permissions', () => {
    it('only goals.manage creates cycles (audited)', async () => {
      expect((await emp.post('/goals/cycles', { name: '2027 Q1', startDate: '2027-01-01', endDate: '2027-03-31' })).status).toBe(403);
      expect((await lead.post('/goals/cycles', { name: '2027 Q1', startDate: '2027-01-01', endDate: '2027-03-31' })).status).toBe(403);
      expect((await owner.post('/goals/cycles', { name: '역순', startDate: '2027-03-01', endDate: '2027-01-01' })).status).toBe(400);
      // 진행 중 주기: 오늘(2026-12) 기준 경과 비율이 생기도록 지난달부터
      const r = await owner.post('/goals/cycles', { name: '2026 Q4', startDate: '2026-10-01', endDate: '2026-12-31', status: 'ACTIVE' });
      expect(r.status).toBe(201);
      cycleId = r.body.id;
      expect(r.body.status).toBe('ACTIVE');
      expect(await prisma.auditLog.count({ where: { action: 'goal.cycle.created', entityId: cycleId } })).toBe(1);
      const list = await guest.get('/goals/cycles');
      expect(list.status).toBe(200);
      expect(list.body.map((c: { id: string }) => c.id)).toContain(cycleId);
    });

    it('company objectives need goals.manage; audited', async () => {
      expect((await lead.post('/goals/objectives', { cycleId, level: 'COMPANY', title: '회사 목표' })).status).toBe(403);
      const r = await owner.post('/goals/objectives', { cycleId, level: 'COMPANY', title: '매출 두 배 성장', description: '전사 목표' });
      expect(r.status).toBe(201);
      companyId = r.body.id;
      expect(r.body.canEdit).toBe(true);
      expect(await prisma.auditLog.count({ where: { action: 'goal.objective.created', entityId: companyId } })).toBe(1);
      const kr = await owner.post(`/goals/objectives/${companyId}/key-results`, { title: '월 매출', metricType: 'CURRENCY', startValue: '100', targetValue: '200', unit: '백만원', weight: 2 });
      expect(kr.status).toBe(201);
      companyKrId = kr.body.keyResults[0].id;
      expect(kr.body.keyResults[0]).toEqual(expect.objectContaining({ currentValue: '100', progress: 0, weight: 2 }));
    });

    it('team objectives: MANAGER+ for own department only', async () => {
      expect((await emp.post('/goals/objectives', { cycleId, level: 'TEAM', title: '팀 목표', parentId: companyId })).status).toBe(403);
      expect((await lead.post('/goals/objectives', { cycleId, level: 'TEAM', title: '남의 팀', departmentId: contentId })).status).toBe(403);
      const r = await lead.post('/goals/objectives', { cycleId, level: 'TEAM', title: '테크 플랫폼 안정화', parentId: companyId });
      expect(r.status).toBe(201);
      teamId = r.body.id;
      expect(r.body.departmentId).toBe(techId);
      expect(r.body.parentTitle).toBe('매출 두 배 성장');
    });

    it('personal objectives: everyone except guests; alignment rules', async () => {
      expect((await guest.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: '게스트 목표' })).status).toBe(403);
      expect((await emp.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: '남의 것', ownerId: otherId })).status).toBe(403);
      const r = await emp.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: '배포 자동화 완성', parentId: teamId });
      expect(r.status).toBe(201);
      personalId = r.body.id;
      expect(r.body.ownerId).toBe(empId);
      expect(r.body.departmentId).toBe(techId);
      // 개인 목표는 팀 목표의 상위가 될 수 없다
      expect((await lead.patch(`/goals/objectives/${teamId}`, { parentId: personalId })).status).toBe(400);
      // 순환 금지
      expect((await owner.patch(`/goals/objectives/${companyId}`, { parentId: personalId })).status).toBe(400);
      const kr = await emp.post(`/goals/objectives/${personalId}/key-results`, { title: '배포 시간(분)', startValue: 60, targetValue: 10 });
      expect(kr.status).toBe(201);
      personalKrId = kr.body.keyResults[0].id;
    });
  });

  describe('visibility', () => {
    beforeAll(async () => {
      privateId = (await emp.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: '비밀이직준비알파', visibility: 'PRIVATE' })).body.id;
      teamVisId = (await emp.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: '팀공개베타목표', visibility: 'TEAM' })).body.id;
    });

    it('PRIVATE: owner + goals.manage only', async () => {
      for (const c of [emp, exec, owner]) expect((await c.get(`/goals/objectives/${privateId}`)).status).toBe(200);
      for (const c of [lead, other, guest]) expect((await c.get(`/goals/objectives/${privateId}`)).status).toBe(404);
      const list = await other.get(`/goals/objectives?cycleId=${cycleId}`);
      const ids = list.body.map((o: { id: string }) => o.id);
      expect(ids).toEqual(expect.arrayContaining([companyId, teamId, personalId]));
      expect(ids).not.toContain(privateId);
      expect(ids).not.toContain(teamVisId);
      expect((await exec.get(`/goals/objectives?cycleId=${cycleId}`)).body.map((o: { id: string }) => o.id)).toContain(privateId);
    });

    it('TEAM: same department + execs', async () => {
      expect((await lead.get(`/goals/objectives/${teamVisId}`)).status).toBe(200);
      expect((await exec.get(`/goals/objectives/${teamVisId}`)).status).toBe(200);
      expect((await other.get(`/goals/objectives/${teamVisId}`)).status).toBe(404);
      // 볼 수 없는 목표에 정렬할 수 없다
      expect((await other.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: 'x', parentId: privateId })).status).toBe(400);
    });

    it('KR owner must be able to see the objective', async () => {
      const r = await emp.patch(`/goals/key-results/${personalKrId}`, { ownerId: otherId });
      expect(r.status).toBe(200);
      // 비공개 목표에는 다른 담당자를 둘 수 없다
      const bad = await emp.post(`/goals/objectives/${privateId}/key-results`, { title: '비밀 KR', ownerId: otherId });
      expect(bad.status).toBe(400);
      await emp.patch(`/goals/key-results/${personalKrId}`, { ownerId: empId });
    });

    it('tree hides invisible objectives and computes rollup', async () => {
      const t = await other.get(`/goals/tree?cycleId=${cycleId}`);
      expect(t.status).toBe(200);
      expect(t.body).toHaveLength(1);
      expect(t.body[0].id).toBe(companyId);
      expect(t.body[0].children[0].id).toBe(teamId);
      expect(t.body[0].children[0].children.map((c: { id: string }) => c.id)).toEqual([personalId]);
      const all = JSON.stringify(t.body);
      expect(all).not.toContain('비밀이직준비알파');
    });

    it('search respects visibility', async () => {
      const mine = await emp.get('/search?q=비밀이직준비&types=goals');
      expect(mine.status).toBe(200);
      expect(mine.body.groups[0]?.items[0]).toEqual(expect.objectContaining({ id: privateId, type: 'goals', href: `/admin/goals/${privateId}` }));
      expect((await other.get('/search?q=비밀이직준비&types=goals')).body.total).toBe(0);
      expect((await lead.get('/search?q=비밀이직준비&types=goals')).body.total).toBe(0);
      expect((await exec.get('/search?q=비밀이직준비&types=goals')).body.total).toBe(1);
      expect((await lead.get('/search?q=팀공개베타&types=goals')).body.total).toBe(1);
      expect((await other.get('/search?q=팀공개베타&types=goals')).body.total).toBe(0);
      // 전체 검색에도 목표 그룹이 포함된다
      const all = await other.get('/search?q=매출 두 배');
      expect(all.body.groups.find((g: { type: string }) => g.type === 'goals')?.items[0]?.id).toBe(companyId);
    });
  });

  describe('check-ins & progress', () => {
    it('owner checks in; history is append-only; others cannot', async () => {
      expect((await other.post(`/goals/key-results/${personalKrId}/check-ins`, { value: '30', confidence: 7 })).status).toBe(403);
      expect((await emp.post(`/goals/key-results/${personalKrId}/check-ins`, { value: '30', confidence: 11 })).status).toBe(400);
      expect((await emp.post(`/goals/key-results/${personalKrId}/check-ins`, { confidence: 7 })).status).toBe(400);
      const a = await emp.post(`/goals/key-results/${personalKrId}/check-ins`, { value: '35', confidence: 8, comment: '첫 체크인' });
      expect(a.status).toBe(201);
      expect(a.body.progress).toBe(0.5); // 60 → 10 감소 목표, 35 = 50%
      const b = await emp.post(`/goals/key-results/${personalKrId}/check-ins`, { value: 20, confidence: 9 });
      expect(b.status).toBe(201);
      const h = await other.get(`/goals/key-results/${personalKrId}/check-ins`);
      expect(h.status).toBe(200);
      expect(h.body.map((c: { value: string }) => Number(c.value))).toEqual([35, 20]);
      expect(h.body[0]).toEqual(expect.objectContaining({ confidence: 8, comment: '첫 체크인', authorName: '테크사원' }));
      const d = await emp.get(`/goals/objectives/${personalId}`);
      expect(d.body.progress).toBe(0.8);
      expect(d.body.keyResults[0].currentValue).toBe('20');
      expect(d.body.keyResults[0].checkIns).toHaveLength(2);
      expect(d.body.keyResults[0].needsCheckIn).toBe(false);
    });

    it('team lead can check in on team KRs; company KR owner edits weights', async () => {
      const kr = await lead.post(`/goals/objectives/${teamId}/key-results`, { title: '장애 0건', metricType: 'BOOLEAN' });
      expect(kr.status).toBe(201);
      const krId = kr.body.keyResults[0].id;
      expect((await emp.post(`/goals/key-results/${krId}/check-ins`, { value: '1', confidence: 5 })).status).toBe(403);
      expect((await lead.post(`/goals/key-results/${krId}/check-ins`, { value: '2', confidence: 5 })).status).toBe(400);
      expect((await lead.post(`/goals/key-results/${krId}/check-ins`, { value: '1', confidence: 9 })).status).toBe(201);
      expect((await owner.post(`/goals/key-results/${companyKrId}/check-ins`, { value: '150', confidence: 6 })).status).toBe(201);
    });

    it('rollup: parent shows aligned children progress (display only)', async () => {
      const d = await owner.get(`/goals/objectives/${companyId}`);
      expect(d.body.progress).toBe(0.5); // 자기 KR (100 → 200 중 150)
      expect(d.body.children.map((c: { id: string }) => c.id)).toEqual([teamId]);
      expect(d.body.rollup).toBe(1); // 팀 목표 KR(달성) 100%
      const t = await owner.get(`/goals/tree?cycleId=${cycleId}`);
      const company = t.body.find((n: { id: string }) => n.id === companyId);
      expect(company.rollup).toBe(1);
      expect(company.children[0].rollup).toBe(0.8);
    });

    it('linked tasks drive LINKED_TASKS progress', async () => {
      const kr = await emp.post(`/goals/objectives/${personalId}/key-results`, { title: '배포 업무 완료', metricType: 'LINKED_TASKS' });
      const krId = kr.body.keyResults.find((k: { title: string }) => k.title === '배포 업무 완료').id;
      const t1 = await prisma.task.create({ data: { organizationId: orgId, title: 'CI 구성', createdById: empId } });
      const t2 = await prisma.task.create({ data: { organizationId: orgId, title: 'CD 구성', createdById: empId } });
      const hidden = await prisma.task.create({ data: { organizationId: orgId, title: '남의 업무', createdById: otherId } });
      expect((await emp.post(`/goals/key-results/${krId}/links`, { taskId: hidden.id })).status).toBe(400);
      expect((await emp.post(`/goals/key-results/${krId}/links`, {})).status).toBe(400);
      await emp.post(`/goals/key-results/${krId}/links`, { taskId: t1.id });
      const r = await emp.post(`/goals/key-results/${krId}/links`, { taskId: t2.id });
      expect(r.status).toBe(201);
      expect((await emp.post(`/goals/key-results/${krId}/links`, { taskId: t2.id })).status).toBe(409);
      let k = r.body.keyResults.find((x: { id: string }) => x.id === krId);
      expect(k.linked).toEqual({ done: 0, total: 2 });
      expect(k.links.map((l: { title: string }) => l.title)).toEqual(['CI 구성', 'CD 구성']);
      await prisma.task.update({ where: { id: t1.id }, data: { status: 'DONE' } });
      const d = await emp.get(`/goals/objectives/${personalId}`);
      k = d.body.keyResults.find((x: { id: string }) => x.id === krId);
      expect(k.progress).toBe(0.5);
      // 다른 사람에게는 볼 수 없는 업무 제목을 숨긴다
      const od = await other.get(`/goals/objectives/${personalId}`);
      const ok = od.body.keyResults.find((x: { id: string }) => x.id === krId);
      expect(ok.links.every((l: { hidden: boolean; title: string | null }) => l.hidden && l.title === null)).toBe(true);
      const c = await emp.post(`/goals/key-results/${krId}/check-ins`, { confidence: 6 });
      expect(c.status).toBe(201);
      expect(c.body.progress).toBe(0.5);
      // (80% + 50%) / 2
      expect(d.body.progress).toBe(0.65);
    });

    it('dashboard summary lists my objectives and KRs needing check-in', async () => {
      await prisma.keyResult.update({ where: { id: personalKrId }, data: { lastCheckInAt: new Date(Date.now() - 9 * 86_400_000) } });
      const s = await emp.get('/goals/summary');
      expect(s.status).toBe(200);
      expect(s.body.objectives.map((o: { id: string }) => o.id)).toEqual(expect.arrayContaining([personalId, privateId]));
      expect(s.body.needCheckIn.map((k: { id: string }) => k.id)).toContain(personalKrId);
    });
  });

  describe('weekly reminder cron', () => {
    afterAll(() => {
      delete process.env.CRON_SECRET;
      resetConfigCache();
    });

    it('404 without CRON_SECRET, 401 with a wrong one', async () => {
      delete process.env.CRON_SECRET;
      resetConfigCache();
      expect((await cron()).status).toBe(404);
      process.env.CRON_SECRET = 'goal-secret';
      resetConfigCache();
      expect((await cron('nope')).status).toBe(401);
      expect((await emp.agent.get('/api/v1/goals/cron')).status).toBe(401);
    });

    it('reminds stale KR owners once per week (idempotent)', async () => {
      process.env.CRON_SECRET = 'goal-secret';
      resetConfigCache();
      // 회사 KR 은 방금 체크인 → 제외, 개인 KR 은 9일 전 체크인 → 대상
      const r1 = await cron('goal-secret');
      expect(r1.status).toBe(200);
      expect(r1.body.reminded).toBe(1);
      const n = await prisma.notification.findMany({ where: { userId: empId, title: { startsWith: '목표 체크인 알림' } } });
      expect(n).toHaveLength(1);
      expect(n[0].link).toBe(`/admin/goals/${personalId}`);
      const r2 = await cron('goal-secret');
      expect(r2.body.reminded).toBe(0);
      expect(await prisma.notification.count({ where: { userId: empId, title: { startsWith: '목표 체크인 알림' } } })).toBe(1);
      // 다음 주에는 다시 알린다
      const nextWeek = await app.get(GoalsReminderService).run(new Date(Date.now() + 7 * 86_400_000));
      expect(nextWeek.reminded).toBeGreaterThanOrEqual(1);
      expect(nextWeek.week).not.toBe(r1.body.week);
    });

    it('week start is Monday in KST', () => {
      expect(kstWeekStart(new Date('2027-01-03T15:30:00Z'))).toBe('2027-01-04'); // 월 00:30 KST
      expect(kstWeekStart(new Date('2027-01-03T14:00:00Z'))).toBe('2026-12-28'); // 일 23:00 KST
    });
  });

  describe('cycle close & copy', () => {
    let nextId: string;

    it('closing is audited and makes objectives read-only', async () => {
      expect((await exec.patch(`/goals/cycles/${cycleId}`, { status: 'CLOSED' })).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { action: 'goal.cycle.status', entityId: cycleId } })).toBe(1);
      expect((await emp.post(`/goals/key-results/${personalKrId}/check-ins`, { value: '15', confidence: 8 })).status).toBe(400);
      expect((await emp.patch(`/goals/objectives/${personalId}`, { title: '바꿈' })).status).toBe(400);
      expect((await emp.post('/goals/objectives', { cycleId, level: 'PERSONAL', title: '새 목표' })).status).toBe(400);
      const d = await emp.get(`/goals/objectives/${personalId}`);
      expect(d.body.canEdit).toBe(false);
      expect(d.body.keyResults.every((k: { canEdit: boolean }) => !k.canEdit)).toBe(true);
    });

    it('copies unfinished objectives/KRs to the next cycle once', async () => {
      nextId = (await owner.post('/goals/cycles', { name: '2027 Q1', startDate: '2027-01-01', endDate: '2027-03-31' })).body.id;
      expect((await emp.post(`/goals/cycles/${nextId}/copy`, { targetCycleId: cycleId })).status).toBe(400);
      const r = await emp.post(`/goals/cycles/${cycleId}/copy`, { targetCycleId: nextId });
      expect(r.status).toBe(201);
      // 직원 본인 목표: 개인(진행 중), 비밀, 팀 공개 — 3개
      expect(r.body.copied).toBe(3);
      const again = await emp.post(`/goals/cycles/${cycleId}/copy`, { targetCycleId: nextId });
      expect(again.body).toEqual(expect.objectContaining({ copied: 0, skipped: 3 }));
      const copy = await prisma.objective.findFirstOrThrow({ where: { cycleId: nextId, copiedFromId: personalId }, include: { keyResults: { include: { links: true } } } });
      expect(copy.ownerId).toBe(empId);
      const numeric = copy.keyResults.find((k) => k.title === '배포 시간(분)')!;
      expect(Number(numeric.startValue)).toBe(20);
      expect(Number(numeric.targetValue)).toBe(10);
      const linked = copy.keyResults.find((k) => k.title === '배포 업무 완료')!;
      expect(linked.links).toHaveLength(2);
      // 경영진은 나머지(회사·팀) 미완료 목표 복사 — 팀 목표는 100% 라 제외, 회사 목표는 정렬 없이
      const ex = await exec.post(`/goals/cycles/${cycleId}/copy`, { targetCycleId: nextId });
      expect(ex.body.copied).toBe(1);
      const companyCopy = await prisma.objective.findFirstOrThrow({ where: { cycleId: nextId, copiedFromId: companyId } });
      expect(companyCopy.parentId).toBeNull();
      expect(await prisma.auditLog.count({ where: { action: 'goal.cycle.copied' } })).toBe(3);
    });
  });
});
