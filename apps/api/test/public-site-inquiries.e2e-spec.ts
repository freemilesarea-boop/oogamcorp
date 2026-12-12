import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { INQUIRY_CONSENT_VERSION, issueFormToken, verifyFormToken } from '../src/modules/public-site/inquiry-guard';
import { SiteRevalidateService } from '../src/modules/cms/site-revalidate';
import { loadConfig } from '../src/config/configuration';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

/** 10단계: 공개 사이트 문의 처리 흐름 (스팸 방지·접수 제한·상태/담당자·CSV·거래처 등록·캐시 갱신) */
describe('Public site inquiries (phase 10)', () => {
  let app: INestApplication;
  let orgId: string;
  let exec: Client;
  let manager: Client;
  let handlerNoCrm: Client;
  let execId: string;
  let handlerNoCrmId: string;
  let managerId: string;
  const pub = () => request(app.getHttpServer());
  let ipSeq = 10;
  const nextIp = () => `198.51.100.${ipSeq++}`;
  const base = (over: object = {}) => ({
    name: '김문의', email: 'Inquiry@Example.com', phone: '02-123-4567', company: '테스트상사', category: 'PARTNERSHIP',
    message: '제휴 관련하여 미팅을 요청드립니다. 회신 부탁드립니다.', privacyConsent: true,
    formToken: issueFormToken(Date.now() - 8_000), consentVersion: INQUIRY_CONSENT_VERSION, ...over,
  });
  const send = (body: object, ip = nextIp()) => pub().post('/api/v1/public/inquiries').set('X-Forwarded-For', ip).send(body);

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const ex = await createUser(orgId, 'EXECUTIVE', { name: '임원 담당' });
    const m = await createUser(orgId, 'MANAGER');
    const h = await createUser(orgId, 'EMPLOYEE', { name: '문의 담당' });
    await grantModule(orgId, h.id, 'cms.inquiries');
    execId = ex.id;
    managerId = m.id;
    handlerNoCrmId = h.id;
    exec = await login(app, ex.email);
    manager = await login(app, m.email);
    handlerNoCrm = await login(app, h.email);
  });
  afterAll(async () => {
    delete process.env.INQUIRY_RATE_LIMIT;
    await app.close();
    await prisma.$disconnect();
  });

  describe('form token & spam checks', () => {
    it('issues a signed form token with the current consent version', async () => {
      const res = await pub().get('/api/v1/public/inquiries/form');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.body.consentVersion).toBe(INQUIRY_CONSENT_VERSION);
      expect(res.body.minFillSeconds).toBeGreaterThan(0);
      expect(verifyFormToken(res.body.token).ok).toBe(true);
    });

    it('verifies signatures and expiry', () => {
      const t = issueFormToken(Date.now() - 5000);
      expect(verifyFormToken(t)).toMatchObject({ ok: true });
      expect(verifyFormToken(undefined)).toEqual({ ok: false, reason: 'missing' });
      expect(verifyFormToken(t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))).toEqual({ ok: false, reason: 'invalid' });
      expect(verifyFormToken(`${Date.now() - 5000}.forgedforgedforgedforged`)).toEqual({ ok: false, reason: 'invalid' });
      expect(verifyFormToken(issueFormToken(Date.now() - 25 * 3600_000))).toEqual({ ok: false, reason: 'expired' });
      expect(verifyFormToken(issueFormToken(Date.now() + 10 * 60_000))).toEqual({ ok: false, reason: 'expired' });
    });

    it('rejects missing/forged/expired tokens and outdated consent versions (nothing stored)', async () => {
      const { formToken: _t, ...noToken } = base();
      expect((await send(noToken)).status).toBe(400);
      expect((await send(base({ formToken: 'abc' }))).status).toBe(400);
      expect((await send(base({ formToken: issueFormToken(Date.now() - 2 * 86_400_000) }))).body.message).toContain('만료');
      expect((await send(base({ consentVersion: '2020-01-01' }))).status).toBe(400);
      const { consentVersion: _v, ...noVersion } = base();
      expect((await send(noVersion)).status).toBe(400);
      expect(await prisma.contactInquiry.count()).toBe(0);
    });

    it('validates fields server-side', async () => {
      expect((await send(base({ name: 'http://spam.example' }))).status).toBe(400);
      expect((await send(base({ name: '<b>x</b>' }))).status).toBe(400);
      expect((await send(base({ name: '   ' }))).status).toBe(400);
      expect((await send(base({ message: '          짧음       ' }))).status).toBe(400);
      expect((await send(base({ category: 'HACK' }))).status).toBe(400);
      expect((await send(base({ privacyConsent: 'true' }))).status).toBe(400);
      expect(await prisma.contactInquiry.count()).toBe(0);
    });

    it('silently drops too-fast submissions and honeypot hits', async () => {
      const fast = await send(base({ formToken: issueFormToken(Date.now() - 500) }));
      expect(fast.status).toBe(201);
      expect(fast.body).toEqual({ ok: true });
      const honey = await send(base({ website: 'x' }));
      expect(honey.status).toBe(201);
      expect(await prisma.contactInquiry.count()).toBe(0);
    });

    it('stores link-heavy messages as SPAM without notifying', async () => {
      const before = await prisma.notification.count();
      const res = await send(base({ message: '광고 http://a.example http://b.example www.c.example https://d.example 지금 방문' }));
      expect(res.status).toBe(201);
      const row = await prisma.contactInquiry.findFirstOrThrow();
      expect(row.status).toBe('SPAM');
      expect(await prisma.notification.count()).toBe(before);
      // 기본 목록에서는 숨김
      const list = await exec.get('/cms/inquiries');
      expect(list.body.total).toBe(0);
      expect((await exec.get('/cms/inquiries?status=SPAM')).body.total).toBe(1);
      await prisma.contactInquiry.deleteMany();
    });

    it('rate-limits per IP hash in the database', async () => {
      process.env.INQUIRY_RATE_LIMIT = '2';
      const ip = '192.0.2.77';
      expect((await send(base(), ip)).status).toBe(201);
      expect((await send(base(), ip)).status).toBe(201);
      const third = await send(base(), ip);
      expect(third.status).toBe(429);
      expect(third.body.message).toContain('잠시 후');
      // 다른 IP 는 영향 없음
      expect((await send(base())).status).toBe(201);
      delete process.env.INQUIRY_RATE_LIMIT;
      expect(await prisma.contactInquiry.count()).toBe(3);
    });
  });

  describe('admin workflow', () => {
    let id: string;

    beforeAll(async () => {
      await prisma.contactInquiry.deleteMany();
      await prisma.notification.deleteMany();
      expect((await send(base({ name: '박고객', company: '고객사' }))).status).toBe(201);
      id = (await prisma.contactInquiry.findFirstOrThrow()).id;
    });

    it('notifies every cms.inquiries holder (role or module grant) with a deep link', async () => {
      const notes = await prisma.notification.findMany({ where: { link: `/admin/cms/inquiries?id=${id}` } });
      const users = new Set(notes.map((n) => n.userId));
      expect(users.has(execId)).toBe(true);
      expect(users.has(handlerNoCrmId)).toBe(true);
      expect(users.has(managerId)).toBe(false);
      expect(notes.every((n) => !`${n.title}${n.body}`.includes('박고객'))).toBe(true);
    });

    it('lists assignees and assigns only cms.inquiries holders (assignee is notified)', async () => {
      const a = await exec.get('/cms/inquiries/assignees');
      expect(a.status).toBe(200);
      const ids = a.body.map((u: { id: string }) => u.id);
      expect(ids).toEqual(expect.arrayContaining([execId, handlerNoCrmId]));
      expect(ids).not.toContain(managerId);

      expect((await exec.patch(`/cms/inquiries/${id}`, { assigneeId: managerId })).status).toBe(400);
      expect((await exec.patch(`/cms/inquiries/${id}`, { assigneeId: 'not-a-uuid' })).status).toBe(400);
      const upd = await exec.patch(`/cms/inquiries/${id}`, { assigneeId: handlerNoCrmId, status: 'IN_PROGRESS' });
      expect(upd.status).toBe(200);
      expect(upd.body.assignee).toEqual({ id: handlerNoCrmId, name: '문의 담당' });
      expect(await prisma.notification.count({ where: { userId: handlerNoCrmId, title: { contains: '담당자로 지정' } } })).toBe(1);

      expect((await handlerNoCrm.get('/cms/inquiries?assignee=me')).body.total).toBe(1);
      expect((await exec.get('/cms/inquiries?assignee=me')).body.total).toBe(0);
      expect((await exec.get('/cms/inquiries?assignee=none')).body.total).toBe(0);
      expect((await exec.get('/cms/inquiries?assignee=bogus')).status).toBe(400);
    });

    it('moves through 새 문의 → 확인 → 답변 완료 → 보관 (archived hidden by default)', async () => {
      expect((await exec.patch(`/cms/inquiries/${id}`, { status: 'RESOLVED', internalNote: '메일로 회신함' })).body.status).toBe('RESOLVED');
      const arch = await exec.patch(`/cms/inquiries/${id}`, { status: 'ARCHIVED' });
      expect(arch.body.status).toBe('ARCHIVED');
      expect((await exec.get('/cms/inquiries')).body.total).toBe(0);
      expect((await exec.get('/cms/inquiries?status=ARCHIVED')).body.total).toBe(1);
      expect((await exec.get('/cms/inquiries?status=ALL')).body.total).toBe(1);
      expect((await exec.get('/cms/inquiries?status=BOGUS')).status).toBe(400);
      const audits = await prisma.auditLog.findMany({ where: { action: 'cms.inquiry.updated', entityId: id }, orderBy: { createdAt: 'asc' } });
      expect(audits.map((a) => (a.metadata as { to: string }).to)).toEqual(['IN_PROGRESS', 'RESOLVED', 'ARCHIVED']);
      // 다시 확인 상태로 되돌릴 수 있음
      expect((await exec.patch(`/cms/inquiries/${id}`, { status: 'IN_PROGRESS' })).body.status).toBe('IN_PROGRESS');
    });

    it('filters by received date (KST)', async () => {
      const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
      expect((await exec.get(`/cms/inquiries?from=${today}&to=${today}`)).body.total).toBe(1);
      expect((await exec.get('/cms/inquiries?from=2020-01-01&to=2020-01-31')).body.total).toBe(0);
      expect((await exec.get('/cms/inquiries?from=2020-1-1')).status).toBe(400);
    });

    it('exports CSV (BOM, formula-safe) with audit; managers are forbidden', async () => {
      await prisma.contactInquiry.update({ where: { id }, data: { internalNote: '=HYPERLINK("x")' } });
      const res = await exec.get('/cms/inquiries/export?status=ALL');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain('attachment');
      expect(res.text.charCodeAt(0)).toBe(0xfeff);
      expect(res.text).toContain('접수 일시');
      expect(res.text).toContain('박고객');
      expect(res.text).toContain(`'=HYPERLINK`);
      expect(await prisma.auditLog.count({ where: { action: 'cms.inquiry.exported' } })).toBe(1);
      expect((await manager.get('/cms/inquiries/export')).status).toBe(403);
    });

    it('converts to a CRM client only with crm.write; second conversion conflicts', async () => {
      // cms.inquiries 만 있고 crm.write 없음 → 403
      expect((await handlerNoCrm.post(`/cms/inquiries/${id}/convert`)).status).toBe(403);
      expect((await manager.post(`/cms/inquiries/${id}/convert`)).status).toBe(403);
      const res = await exec.post(`/cms/inquiries/${id}/convert`);
      expect(res.status).toBe(201);
      expect(res.body.client.name).toBe('고객사');
      const client = await prisma.client.findUniqueOrThrow({ where: { id: res.body.clientId }, include: { contacts: true, activities: true } });
      expect(client.status).toBe('LEAD');
      expect(client.email).toBe('inquiry@example.com');
      expect(client.ownerId).toBe(handlerNoCrmId);
      expect(client.contacts).toHaveLength(1);
      expect(client.contacts[0]).toMatchObject({ name: '박고객', isPrimary: true });
      expect(client.activities[0].summary).toContain('[홈페이지 문의]');
      expect(await prisma.auditLog.count({ where: { action: 'cms.inquiry.converted', entityId: id } })).toBe(1);
      expect((await exec.post(`/cms/inquiries/${id}/convert`)).status).toBe(409);
      // 거래처가 삭제되면 다시 등록 가능
      await prisma.client.update({ where: { id: client.id }, data: { deletedAt: new Date() } });
      expect((await exec.post(`/cms/inquiries/${id}/convert`)).status).toBe(201);
    });

    it('drops crm.* when backoffice is disabled (permission prefix) → convert forbidden', async () => {
      // 백오피스가 꺼진 배포는 DISABLED_PERMISSION_PREFIXES 에 crm. 이 들어간다 (serverless/env-defaults.ts)
      const disabled = loadConfig().disabledPermissionPrefixes;
      disabled.push('crm.');
      try {
        const ex2 = await login(app, (await prisma.user.findUniqueOrThrow({ where: { id: execId } })).email);
        const res = await ex2.post(`/cms/inquiries/${id}/convert`);
        expect(res.status).toBe(403);
      } finally {
        disabled.splice(disabled.indexOf('crm.'), 1);
      }
    });
  });

  describe('public cache revalidation hook', () => {
    it('is a no-op without REVALIDATE_SECRET/REVALIDATE_URL and never fails CMS writes', async () => {
      const svc = app.get(SiteRevalidateService);
      expect(svc.enabled()).toBe(false);
      expect(await svc.send('test')).toBe(false);
      process.env.REVALIDATE_SECRET = 'test-secret';
      process.env.REVALIDATE_URL = 'http://127.0.0.1:9/api/revalidate'; // 연결 거부 포트
      try {
        expect(svc.enabled()).toBe(true);
        expect(await svc.send('test')).toBe(false);
        const owner = await login(app, 'owner@test.oogam');
        const res = await owner.post('/cms/posts', { type: 'NEWS', title: '캐시 갱신 테스트', body: '본문' });
        expect(res.status).toBe(201);
      } finally {
        delete process.env.REVALIDATE_SECRET;
        delete process.env.REVALIDATE_URL;
      }
    });
  });
});
