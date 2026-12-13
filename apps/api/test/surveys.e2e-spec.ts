import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetConfigCache } from '../src/config/configuration';
import { SurveysCronService } from '../src/modules/surveys/surveys-cron.service';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

describe('Surveys & polls', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let exec: Client;
  let mgr: Client;
  let emp: Client;
  let emp2: Client;
  let emp3: Client;
  let other: Client;
  let guest: Client;
  let empId: string;
  let emp2Id: string;
  let emp3Id: string;
  let otherId: string;
  let mgrId: string;
  let techId: string;

  const question = (type: string, extra: object = {}) => ({ type, title: `${type} 문항`, ...extra });
  const choice = (type: string, extra: object = {}) => question(type, { options: [{ label: '가' }, { label: '나' }, { label: '다' }], ...extra });

  async function createSurvey(c: Client, body: object) {
    const res = await c.post('/surveys', { title: '설문', questions: [choice('SINGLE_CHOICE', { required: true })], ...body });
    expect(res.status).toBe(201);
    return res.body as { id: string; questions: { id: string; type: string; options: { id: string }[] }[] };
  }
  async function openSurvey(c: Client, body: object) {
    const s = await createSurvey(c, body);
    const p = await c.post(`/surveys/${s.id}/publish`);
    expect(p.status).toBe(200);
    return s;
  }
  const answerFirst = (s: { questions: { id: string; options: { id: string }[] }[] }, idx = 0) => ({ answers: [{ questionId: s.questions[0].id, optionIds: [s.questions[0].options[idx].id] }] });

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원' });
    const m = await createUser(orgId, 'MANAGER', { departmentName: '테크' });
    const e1 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원1' });
    const e2 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원2' });
    const e3 = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원3' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '타팀' });
    const g = await createUser(orgId, 'GUEST');
    empId = e1.id;
    mgrId = m.id;
    emp2Id = e2.id;
    emp3Id = e3.id;
    otherId = o.id;
    techId = (await prisma.department.findFirstOrThrow({ where: { organizationId: orgId, name: '테크' } })).id;
    exec = await login(app, ex.email);
    mgr = await login(app, m.email);
    emp = await login(app, e1.email);
    emp2 = await login(app, e2.email);
    emp3 = await login(app, e3.email);
    other = await login(app, o.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('schema-level anonymity', () => {
    it('participation table has only (surveyId, userId) and no join path to responses', async () => {
      const cols = async (t: string) =>
        (await prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${t} ORDER BY column_name`).map((c) => c.column_name);
      expect(await cols('survey_participations')).toEqual(['surveyId', 'userId']);
      const resp = await cols('survey_responses');
      expect(resp).toEqual(['editedAt', 'id', 'respondentId', 'submittedAt', 'surveyId']);
      expect(resp).not.toContain('createdAt');
      expect(resp).not.toContain('participationId');
      // 외래 키: 참여 → 설문만, 응답 → 설문만 (서로를 가리키지 않음)
      const fks = await prisma.$queryRaw<{ table_name: string; ref: string }[]>`
        SELECT tc.table_name, ccu.table_name AS ref FROM information_schema.table_constraints tc
        JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema() AND tc.table_name IN ('survey_participations', 'survey_responses')`;
      expect(fks.every((f) => f.ref === 'surveys')).toBe(true);
    });
  });

  describe('permissions & audience', () => {
    it('only surveys.create holders can create; guests can read', async () => {
      expect((await emp.post('/surveys', { title: 'x', questions: [] })).status).toBe(403);
      expect((await guest.get('/surveys')).status).toBe(200);
      const s = await createSurvey(mgr, { title: '매니저 설문' });
      expect(s.id).toBeTruthy();
    });

    it('rejects invalid definitions', async () => {
      expect((await owner.post('/surveys', { title: 'x', questions: [question('SINGLE_CHOICE', { options: [{ label: '하나' }] })] })).status).toBe(400);
      expect((await owner.post('/surveys', { title: 'x', questions: [question('SCALE', { scaleMin: 1, scaleMax: 10 })] })).status).toBe(400);
      expect((await owner.post('/surveys', { title: 'x', anonymity: 'ANONYMOUS', allowEdit: true, questions: [choice('SINGLE_CHOICE')] })).status).toBe(400);
      expect((await owner.post('/surveys', { title: 'x', audience: 'DEPARTMENTS', audienceDeptIds: [], questions: [choice('SINGLE_CHOICE')] })).status).toBe(400);
      const s = await createSurvey(owner, { questions: [] });
      expect((await owner.post(`/surveys/${s.id}/publish`)).status).toBe(400);
    });

    it('drafts are invisible to the audience; department audience is enforced on read, respond and list', async () => {
      const s = await createSurvey(owner, { title: '테크 부서 설문 알파', audience: 'DEPARTMENTS', audienceDeptIds: [techId] });
      expect((await emp.get(`/surveys/${s.id}`)).status).toBe(404);
      await owner.post(`/surveys/${s.id}/publish`);
      expect((await emp.get(`/surveys/${s.id}`)).status).toBe(200);
      expect((await other.get(`/surveys/${s.id}`)).status).toBe(404);
      expect((await other.post(`/surveys/${s.id}/responses`, answerFirst(s))).status).toBe(404);
      const list = await other.get('/surveys?tab=open');
      expect(list.body.items.map((i: { id: string }) => i.id)).not.toContain(s.id);
      expect((await emp.get('/surveys?tab=open')).body.items.map((i: { id: string }) => i.id)).toContain(s.id);
      // 통합 검색: 대상자만
      const hits = (c: Client) => c.get(`/search?q=${encodeURIComponent('부서 설문 알파')}&types=surveys`);
      expect((await hits(emp)).body.groups[0]?.items[0]?.id).toBe(s.id);
      expect((await hits(other)).body.groups).toHaveLength(0);
    });

    it('user audience; managers of other surveys cannot manage, executives can', async () => {
      const s = await openSurvey(owner, { audience: 'USERS', audienceUserIds: [empId] });
      expect((await emp.get(`/surveys/${s.id}`)).status).toBe(200);
      expect((await emp2.get(`/surveys/${s.id}`)).status).toBe(404);
      const m = await openSurvey(mgr, { audience: 'ALL' });
      expect((await emp.post(`/surveys/${m.id}/close`)).status).toBe(403);
      expect((await exec.post(`/surveys/${m.id}/close`)).status).toBe(200);
      const logs = await prisma.auditLog.findMany({ where: { entityId: m.id }, select: { action: true } });
      expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['survey.opened', 'survey.closed']));
      expect((await owner.del(`/surveys/${m.id}`)).status).toBe(200);
      expect((await prisma.auditLog.count({ where: { entityId: m.id, action: 'survey.deleted' } }))).toBe(1);
      expect((await emp.get(`/surveys/${m.id}`)).status).toBe(404);
    });

    it('notifies the audience when opened', async () => {
      const s = await openSurvey(owner, { title: '알림 확인 설문', audience: 'DEPARTMENTS', audienceDeptIds: [techId] });
      const n = await prisma.notification.findMany({ where: { link: `/admin/surveys/${s.id}` }, select: { userId: true } });
      expect(n.map((x) => x.userId)).toEqual(expect.arrayContaining([empId, emp2Id, emp3Id]));
      expect(n.map((x) => x.userId)).not.toContain(otherId);
    });
  });

  describe('responses', () => {
    it('validates answers per type and requires required questions', async () => {
      const s = await openSurvey(owner, {
        questions: [choice('SINGLE_CHOICE', { required: true, allowOther: true }), question('SCALE', { scaleMin: 0, scaleMax: 10 }), question('DATE'), choice('RANKING'), question('TEXT')],
      });
      const [q1, q2, q3, q4] = s.questions;
      expect((await emp.post(`/surveys/${s.id}/responses`, { answers: [] })).status).toBe(400);
      expect((await emp.post(`/surveys/${s.id}/responses`, { answers: [{ questionId: q1.id, optionIds: [q1.options[0].id] }, { questionId: q2.id, number: 11 }] })).status).toBe(400);
      expect((await emp.post(`/surveys/${s.id}/responses`, { answers: [{ questionId: q1.id, otherText: '직접' }, { questionId: q3.id, date: '2026-13-01' }] })).status).toBe(400);
      expect((await emp.post(`/surveys/${s.id}/responses`, { answers: [{ questionId: q1.id, otherText: '직접' }, { questionId: q4.id, optionIds: [q4.options[0].id] }] })).status).toBe(400);
      const ok = await emp.post(`/surveys/${s.id}/responses`, {
        answers: [{ questionId: q1.id, otherText: '직접' }, { questionId: q2.id, number: 7 }, { questionId: q3.id, date: '2026-12-25' }, { questionId: q4.id, optionIds: q4.options.map((o) => o.id).reverse() }],
      });
      expect(ok.status).toBe(200);
      const me = await emp.get(`/surveys/${s.id}`);
      expect(me.body.responded).toBe(true);
      expect(me.body.myAnswers.find((a: { questionId: string }) => a.questionId === q3.id).date).toBe('2026-12-25');
    });

    it('one response per user, including concurrent submits (named and anonymous)', async () => {
      for (const anonymity of ['NAMED', 'ANONYMOUS']) {
        const s = await openSurvey(owner, { anonymity });
        const results = await Promise.all([1, 2, 3, 4].map(() => emp2.post(`/surveys/${s.id}/responses`, answerFirst(s))));
        expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
        expect(await prisma.surveyResponse.count({ where: { surveyId: s.id } })).toBe(1);
        expect(await prisma.surveyParticipation.count({ where: { surveyId: s.id } })).toBe(1);
      }
    });

    it('allows editing until close for named surveys only', async () => {
      const s = await openSurvey(owner, { allowEdit: true });
      await emp.post(`/surveys/${s.id}/responses`, answerFirst(s, 0));
      expect((await emp.put(`/surveys/${s.id}/responses/me`, answerFirst(s, 1))).status).toBe(200);
      const r = await prisma.surveyResponse.findFirstOrThrow({ where: { surveyId: s.id }, include: { answers: true } });
      expect(r.answers[0].optionIds).toEqual([s.questions[0].options[1].id]);
      expect(r.editedAt).toBeTruthy();
      await owner.post(`/surveys/${s.id}/close`);
      expect((await emp.put(`/surveys/${s.id}/responses/me`, answerFirst(s, 0))).status).toBe(400);
      const a = await openSurvey(owner, { anonymity: 'ANONYMOUS' });
      await emp.post(`/surveys/${a.id}/responses`, answerFirst(a));
      expect((await emp.put(`/surveys/${a.id}/responses/me`, answerFirst(a, 1))).status).toBe(400);
    });
  });

  describe('anonymous surveys', () => {
    let s: Awaited<ReturnType<typeof openSurvey>>;
    beforeAll(async () => {
      s = await openSurvey(owner, {
        title: '익명 만족도', anonymity: 'ANONYMOUS', resultsVisibility: 'ALWAYS', audience: 'DEPARTMENTS', audienceDeptIds: [techId],
        questions: [choice('SINGLE_CHOICE', { required: true }), question('LONG_TEXT')],
      });
    });

    it('stores responses without respondent or timestamps, and the DB refuses otherwise', async () => {
      expect((await emp.post(`/surveys/${s.id}/responses`, { answers: [{ questionId: s.questions[0].id, optionIds: [s.questions[0].options[0].id] }, { questionId: s.questions[1].id, text: '의견1' }] })).status).toBe(200);
      const rows = await prisma.surveyResponse.findMany({ where: { surveyId: s.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ respondentId: null, submittedAt: null, editedAt: null });
      await expect(prisma.surveyResponse.create({ data: { surveyId: s.id, respondentId: empId } })).rejects.toThrow(/anonymous/);
      await expect(prisma.surveyResponse.update({ where: { id: rows[0].id }, data: { submittedAt: new Date() } })).rejects.toThrow(/anonymous/);
      // 내 응답은 다시 보여주지 않는다
      const me = await emp.get(`/surveys/${s.id}`);
      expect(me.body.responded).toBe(true);
      expect(me.body.myAnswers).toBeNull();
    });

    it('locks results under 3 responses for everyone (author included), then opens', async () => {
      const locked = await owner.get(`/surveys/${s.id}/results`);
      expect(locked.status).toBe(200);
      expect(locked.body.locked).toBe(true);
      expect(locked.body.lockedMessage).toBe('응답이 3명 이상일 때 공개됩니다');
      expect(locked.body.questions).toEqual([]);
      expect((await owner.get(`/surveys/${s.id}/export`)).status).toBe(403);
      expect((await emp.get(`/surveys/${s.id}/results`)).body.locked).toBe(true);
      await emp2.post(`/surveys/${s.id}/responses`, { answers: [{ questionId: s.questions[0].id, optionIds: [s.questions[0].options[1].id] }, { questionId: s.questions[1].id, text: '의견2' }] });
      await emp3.post(`/surveys/${s.id}/responses`, answerFirst(s));
      const open = await owner.get(`/surveys/${s.id}/results`);
      expect(open.body.locked).toBe(false);
      expect(open.body.responseCount).toBe(3);
      expect(open.body.questions[0].options.map((o: { count: number }) => o.count)).toEqual([2, 1, 0]);
      expect([...open.body.questions[1].texts].sort()).toEqual(['의견1', '의견2']);
    });

    it('rewrites rows so xmin cannot pair participations with responses', async () => {
      const x = async (t: 'survey_participations' | 'survey_responses') =>
        prisma.$queryRawUnsafe<{ x: string }[]>(`SELECT DISTINCT xmin::text AS x FROM ${t} WHERE "surveyId" = $1::uuid`, s.id);
      const p = await x('survey_participations');
      const r = await x('survey_responses');
      expect(p).toHaveLength(1);
      expect(r).toHaveLength(1);
      expect(p[0].x).toBe(r[0].x);
    });

    it('department rate shows only aggregate counts for groups of 3+', async () => {
      const res = await owner.get(`/surveys/${s.id}/results`);
      const tech = res.body.departments.find((d: { departmentId: string }) => d.departmentId === techId);
      expect(tech).toMatchObject({ responded: 3, audience: 4, hidden: false });
    });

    it('exports answers only (no respondent, no time), shuffled', async () => {
      const csv = await owner.get(`/surveys/${s.id}/export?format=csv`);
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      const lines = csv.text.replace(/^\uFEFF/, '').trim().split(/\r\n/);
      expect(lines[0]).not.toContain('응답자');
      expect(lines[0]).not.toContain('시각');
      expect(lines).toHaveLength(4);
      expect(csv.text).not.toContain('사원1');
      const xlsx = await owner.get(`/surveys/${s.id}/export?format=xlsx`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect((await emp.get(`/surveys/${s.id}/export`)).status).toBe(403);
    });
  });

  describe('results visibility & exports (named)', () => {
    it('AFTER_CLOSE / AFTER_RESPONSE / AUTHOR_ONLY', async () => {
      const ac = await openSurvey(owner, { resultsVisibility: 'AFTER_CLOSE' });
      await emp.post(`/surveys/${ac.id}/responses`, answerFirst(ac));
      expect((await emp.get(`/surveys/${ac.id}/results`)).status).toBe(403);
      expect((await owner.get(`/surveys/${ac.id}/results`)).status).toBe(200);
      await owner.post(`/surveys/${ac.id}/close`);
      expect((await emp.get(`/surveys/${ac.id}/results`)).status).toBe(200);

      const ar = await openSurvey(owner, { resultsVisibility: 'AFTER_RESPONSE' });
      expect((await emp.get(`/surveys/${ar.id}/results`)).status).toBe(403);
      await emp.post(`/surveys/${ar.id}/responses`, answerFirst(ar));
      expect((await emp.get(`/surveys/${ar.id}/results`)).status).toBe(200);
      expect((await emp.get(`/surveys/${ar.id}/results`)).body.departments).toBeUndefined();

      const ao = await openSurvey(mgr, { resultsVisibility: 'AUTHOR_ONLY' });
      await emp.post(`/surveys/${ao.id}/responses`, answerFirst(ao));
      await mgr.post(`/surveys/${ao.id}/close`);
      expect((await emp.get(`/surveys/${ao.id}/results`)).status).toBe(403);
      expect((await mgr.get(`/surveys/${ao.id}/results`)).status).toBe(200);
      expect((await exec.get(`/surveys/${ao.id}/results`)).status).toBe(200);
    });

    it('named export has one row per respondent with name and time; department rates', async () => {
      const s = await openSurvey(owner, { audience: 'DEPARTMENTS', audienceDeptIds: [techId] });
      await emp.post(`/surveys/${s.id}/responses`, answerFirst(s, 2));
      const csv = await owner.get(`/surveys/${s.id}/export`);
      const lines = csv.text.replace(/^\uFEFF/, '').trim().split(/\r\n/);
      expect(lines[0].split(',').slice(0, 4)).toEqual(['응답자', '이메일', '부서', '제출 시각']);
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain('사원1');
      expect(lines[1]).toContain('다');
      const res = await owner.get(`/surveys/${s.id}/results`);
      expect(res.body.departments.find((d: { departmentId: string }) => d.departmentId === techId)).toMatchObject({ audience: 4, responded: 1, rate: 25 });
      expect(res.body.responseRate).toBe(25);
    });
  });

  describe('auto close & reminders', () => {
    it('closes lazily on read once closesAt has passed', async () => {
      const s = await openSurvey(owner, { closesAt: new Date(Date.now() + 3600_000).toISOString() });
      await prisma.survey.update({ where: { id: s.id }, data: { closesAt: new Date(Date.now() - 1000) } });
      const r = await emp.get(`/surveys/${s.id}`);
      expect(r.body.effectiveStatus).toBe('CLOSED');
      expect((await prisma.survey.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('CLOSED');
      expect((await emp.post(`/surveys/${s.id}/responses`, answerFirst(s))).status).toBe(400);
      expect(await prisma.auditLog.count({ where: { entityId: s.id, action: 'survey.closed' } })).toBe(1);
    });

    it('cron: secret required; reminds non-respondents once (idempotent) and closes due surveys', async () => {
      const cron = (secret?: string) => {
        const req = request(app.getHttpServer()).get('/api/v1/surveys/cron');
        return secret ? req.set('Authorization', `Bearer ${secret}`) : req;
      };
      delete process.env.CRON_SECRET;
      resetConfigCache();
      expect((await cron()).status).toBe(404);
      process.env.CRON_SECRET = 'survey-secret';
      resetConfigCache();
      expect((await cron('wrong')).status).toBe(401);

      const s = await openSurvey(owner, { title: '마감 임박 설문', audience: 'DEPARTMENTS', audienceDeptIds: [techId], closesAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
      await emp.post(`/surveys/${s.id}/responses`, answerFirst(s));
      const first = await cron('survey-secret');
      expect(first.status).toBe(200);
      const svc = app.get(SurveysCronService);
      await Promise.all([svc.run(), svc.run()]);
      const reminders = await prisma.notification.findMany({ where: { link: `/admin/surveys/${s.id}`, title: { startsWith: '[설문 마감 임박]' } }, select: { userId: true } });
      const to = reminders.map((n) => n.userId).sort();
      expect(to).toEqual([mgrId, emp2Id, emp3Id].sort());

      await prisma.survey.update({ where: { id: s.id }, data: { closesAt: new Date(Date.now() - 1000) } });
      const res = await svc.run();
      expect(res.closed).toBeGreaterThanOrEqual(1);
      expect((await prisma.survey.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('CLOSED');
    });

    it('scheduled surveys notify when opensAt arrives (once)', async () => {
      const s = await openSurvey(owner, { title: '예약 설문', audience: 'USERS', audienceUserIds: [otherId], opensAt: new Date(Date.now() + 3600_000).toISOString() });
      expect((await other.get(`/surveys/${s.id}`)).body.effectiveStatus).toBe('SCHEDULED');
      expect((await other.post(`/surveys/${s.id}/responses`, answerFirst(s))).status).toBe(400);
      expect(await prisma.notification.count({ where: { link: `/admin/surveys/${s.id}` } })).toBe(0);
      await prisma.survey.update({ where: { id: s.id }, data: { opensAt: new Date(Date.now() - 1000) } });
      const svc = app.get(SurveysCronService);
      await svc.run();
      await svc.run();
      expect(await prisma.notification.count({ where: { link: `/admin/surveys/${s.id}`, userId: otherId } })).toBe(1);
    });
  });

  describe('quick polls on announcements', () => {
    it('attaches a poll to an announcement; audience follows announcement visibility', async () => {
      const a = await owner.post('/announcements', { title: '회식 장소 투표', body: '골라 주세요', scope: 'DEPARTMENT', departmentId: techId });
      expect(a.status).toBe(201);
      expect((await emp.post('/surveys/polls', { announcementId: a.body.id, question: 'q', options: ['a', 'b'] })).status).toBe(403);
      const p = await owner.post('/surveys/polls', { announcementId: a.body.id, question: '어디로 갈까요?', options: ['고기', '회'], multiple: false });
      expect(p.status).toBe(201);
      expect(p.body.kind).toBe('POLL');
      const polls = await emp.get(`/surveys/polls?announcementId=${a.body.id}`);
      expect(polls.body).toHaveLength(1);
      expect(polls.body[0].results).toBeNull();
      await emp.post(`/surveys/${p.body.id}/responses`, { answers: [{ questionId: p.body.questions[0].id, optionIds: [p.body.questions[0].options[0].id] }] });
      const after = await emp.get(`/surveys/polls?announcementId=${a.body.id}`);
      expect(after.body[0].results.questions[0].options[0].count).toBe(1);
      expect((await other.get(`/surveys/polls?announcementId=${a.body.id}`)).body).toHaveLength(0);
      expect((await other.post(`/surveys/${p.body.id}/responses`, { answers: [] })).status).toBe(404);
      // 일반 설문 목록에는 나오지 않는다
      expect((await emp.get('/surveys?tab=open')).body.items.map((i: { id: string }) => i.id)).not.toContain(p.body.id);
    });
  });
});
