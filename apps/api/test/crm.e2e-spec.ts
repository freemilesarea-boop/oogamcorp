import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetConfigCache } from '../src/config/configuration';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const KST = 9 * 3_600_000;
const kstToday = () => {
  const k = new Date(Date.now() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => ymd(new Date(kstToday().getTime() + n * 86_400_000));

/** 9단계: 거래처·계약 관리 (CRM) */
describe('CRM (clients & contracts)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let ownerId: string;
  let executive: Client;
  let manager: Client;
  let managerId: string;
  let employee: Client;
  let guest: Client;
  let hqId: string;
  let storeId: string;
  let contractId: string;

  const cron = (secret?: string) => {
    const r = request(app.getHttpServer()).get('/api/v1/crm/cron');
    return secret ? r.set('Authorization', `Bearer ${secret}`) : r;
  };

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const e = await createUser(orgId, 'EXECUTIVE');
    const m = await createUser(orgId, 'MANAGER', { name: '김매니저' });
    managerId = m.id;
    const em = await createUser(orgId, 'EMPLOYEE');
    const g = await createUser(orgId, 'GUEST');
    executive = await login(app, e.email);
    manager = await login(app, m.email);
    employee = await login(app, em.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    delete process.env.CRON_SECRET;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  it('members without crm.read get 403', async () => {
    expect((await employee.get('/crm/clients')).status).toBe(403);
    expect((await guest.get('/crm/clients')).status).toBe(403);
    expect((await employee.get('/crm/contracts')).status).toBe(403);
    expect((await employee.post('/crm/clients', { name: 'x' })).status).toBe(403);
  });

  it('manager creates clients; business number is normalized, validated and unique', async () => {
    const hq = await manager.post('/crm/clients', { name: '카페 본사', kind: 'FRANCHISE_HQ', businessNumber: '123-45-67890', tags: ['듣다', ' #가맹 ', '듣다'], ownerId: managerId });
    expect(hq.status).toBe(201);
    hqId = hq.body.id;
    expect(hq.body).toEqual(expect.objectContaining({ businessNumber: '1234567890', businessNumberDisplay: '123-45-67890', tags: ['듣다', '가맹'], status: 'ACTIVE' }));
    expect(hq.body.owner).toEqual(expect.objectContaining({ id: managerId, name: '김매니저' }));

    expect((await manager.post('/crm/clients', { name: '잘못', businessNumber: '12345' })).status).toBe(400);
    expect((await manager.post('/crm/clients', { name: '잘못', businessNumber: '12345678ab' })).status).toBe(400);
    const dup = await manager.post('/crm/clients', { name: '중복', businessNumber: '1234567890' });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toContain('카페 본사');

    const store = await manager.post('/crm/clients', { name: '강남점', kind: 'STORE', parentId: hqId, phone: '010-1111-2222' });
    expect(store.status).toBe(201);
    storeId = store.body.id;
    expect(store.body.parent).toEqual(expect.objectContaining({ id: hqId, name: '카페 본사' }));
    // 순환 금지
    expect((await manager.patch(`/crm/clients/${hqId}`, { parentId: storeId })).status).toBe(400);
    expect((await manager.patch(`/crm/clients/${hqId}`, { parentId: hqId })).status).toBe(400);
    // 수정 시에도 중복 검사
    expect((await manager.patch(`/crm/clients/${storeId}`, { businessNumber: '1234567890' })).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'crm.client.created' } })).toBe(2);
  });

  it('lists with filters and search; detail has children count', async () => {
    const all = await manager.get('/crm/clients');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    expect((await manager.get('/crm/clients?kind=STORE')).body.items.map((c: { id: string }) => c.id)).toEqual([storeId]);
    expect((await manager.get(`/crm/clients?ownerId=${managerId}`)).body.total).toBe(1);
    expect((await manager.get(`/crm/clients?tag=${encodeURIComponent('가맹')}`)).body.items[0].id).toBe(hqId);
    expect((await manager.get('/crm/clients?q=67890')).body.items[0].id).toBe(hqId);
    expect((await manager.get(`/crm/clients?q=${encodeURIComponent('강남')}`)).body.total).toBe(1);
    const detail = await manager.get(`/crm/clients/${hqId}`);
    expect(detail.body.childrenCount).toBe(1);
    expect(detail.body.children[0].id).toBe(storeId);
    expect(detail.body.finance).toBeUndefined(); // finance.read 없음
    // 재무 권한 없이도 사업 구분 선택 목록은 볼 수 있다
    expect((await manager.get('/finance/business-units')).status).toBe(403);
    const units = await manager.get('/crm/business-units');
    expect(units.status).toBe(200);
    expect(Array.isArray(units.body)).toBe(true);
    const tags = await manager.get('/crm/clients/tags');
    expect(tags.body).toEqual(expect.arrayContaining([{ tag: '듣다', count: 1 }]));
  });

  it('contacts and activities', async () => {
    const c1 = await manager.post(`/crm/clients/${storeId}/contacts`, { name: '이점장', title: '점장', phone: '010-2222-3333', isPrimary: true });
    expect(c1.status).toBe(201);
    const c2 = await manager.post(`/crm/clients/${storeId}/contacts`, { name: '박매니저', isPrimary: true });
    expect(c2.status).toBe(201);
    expect((await prisma.clientContact.findUniqueOrThrow({ where: { id: c1.body.id } })).isPrimary).toBe(false);
    expect((await manager.post(`/crm/clients/${storeId}/contacts`, { name: 'x', email: 'not-an-email' })).status).toBe(400);
    expect((await manager.patch(`/crm/clients/${storeId}/contacts/${c1.body.id}`, { title: '대표' })).body.title).toBe('대표');
    expect((await manager.del(`/crm/clients/${storeId}/contacts/${c2.body.id}`)).status).toBe(200);

    const a = await manager.post(`/crm/clients/${storeId}/activities`, { kind: 'CALL', summary: '음원 교체 문의' });
    expect(a.status).toBe(201);
    expect(a.body.author.name).toBe('김매니저');
    expect((await manager.post(`/crm/clients/${storeId}/activities`, { kind: 'NOTE', summary: 'x'.repeat(5001) })).status).toBe(400);
    const list = await manager.get(`/crm/clients/${storeId}/activities`);
    expect(list.body.total).toBe(1);
    // 다른 사람의 기록은 삭제할 수 없다
    expect((await owner.del(`/crm/clients/${storeId}/activities/${a.body.id}`)).status).toBe(403);
    const detail = await manager.get(`/crm/clients/${storeId}`);
    expect(detail.body.contacts.map((c: { name: string }) => c.name)).toEqual(['이점장']);
    expect(detail.body.activities[0].summary).toBe('음원 교체 문의');
  });

  it('contract number auto-generation; manager cannot set or see amounts, executive can', async () => {
    const year = kstToday().getUTCFullYear();
    expect((await manager.post('/crm/contracts', { clientId: storeId, title: '배경음악 서비스', startDate: plusDays(-300), amount: '330000' })).status).toBe(403);
    const r = await manager.post('/crm/contracts', {
      clientId: storeId, title: '배경음악 서비스', startDate: plusDays(-300), endDate: plusDays(10), status: 'ACTIVE', billingCycle: 'MONTHLY', noticeDays: 30,
    });
    expect(r.status).toBe(201);
    contractId = r.body.id;
    expect(r.body.number).toBe(`CT-${year}-0001`);
    expect(r.body).not.toHaveProperty('amount');
    expect(r.body).toEqual(expect.objectContaining({ expiringSoon: true, daysLeft: 10, status: 'ACTIVE' }));

    const r2 = await executive.post('/crm/contracts', { clientId: hqId, title: '가맹 계약', startDate: plusDays(0), endDate: plusDays(200), status: 'ACTIVE', amount: '1200000.5' });
    expect(r2.status).toBe(201);
    expect(r2.body.number).toBe(`CT-${year}-0002`);
    expect(r2.body.amount).toBe('1200000.50');
    expect(r2.body.expiringSoon).toBe(false);
    const viaManager = await manager.get(`/crm/contracts/${r2.body.id}`);
    expect(viaManager.body).not.toHaveProperty('amount');
    expect(JSON.stringify((await manager.get('/crm/contracts')).body)).not.toContain('1200000');
    expect((await executive.get('/crm/contracts')).body.items.find((c: { id: string }) => c.id === r2.body.id).amount).toBe('1200000.50');

    // 직접 입력 번호 + 중복
    const r3 = await executive.post('/crm/contracts', { clientId: hqId, title: '부가 계약', number: 'HQ-001', startDate: plusDays(0) });
    expect(r3.status).toBe(201);
    expect(r3.body.status).toBe('DRAFT');
    expect((await executive.post('/crm/contracts', { clientId: hqId, title: '중복', number: 'HQ-001', startDate: plusDays(0) })).status).toBe(409);
    // 종료일 < 시작일
    expect((await executive.post('/crm/contracts', { clientId: hqId, title: 'x', startDate: plusDays(5), endDate: plusDays(1) })).status).toBe(400);
    expect((await executive.post('/crm/contracts', { clientId: hqId, title: 'x', startDate: '2026-02-30' })).status).toBe(400);
  });

  it('expiring filter', async () => {
    const res = await manager.get('/crm/contracts?expiring=true');
    expect(res.status).toBe(200);
    expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([contractId]);
    expect((await manager.get(`/crm/contracts?clientId=${hqId}`)).body.total).toBe(2);
    expect((await manager.get('/crm/contracts?status=DRAFT')).body.total).toBe(1);
    const detail = await manager.get(`/crm/clients/${storeId}`);
    expect(detail.body.contracts[0].id).toBe(contractId);
    expect(detail.body.contractsCount).toBe(1);
  });

  it('cron: 404 without CRON_SECRET, 401 with a wrong secret', async () => {
    delete process.env.CRON_SECRET;
    resetConfigCache();
    expect((await cron()).status).toBe(404);
    process.env.CRON_SECRET = 'crm-secret';
    resetConfigCache();
    expect((await cron()).status).toBe(401);
    expect((await cron('wrong')).status).toBe(401);
    // 로그인 세션이 있어도 비밀값이 필요하다
    expect((await employee.agent.get('/api/v1/crm/cron')).status).toBe(401);
  });

  it('cron notifies the owner once (idempotent); without owner all crm.write holders', async () => {
    process.env.CRON_SECRET = 'crm-secret';
    resetConfigCache();
    await manager.patch(`/crm/contracts/${contractId}`, { ownerId: managerId });
    const r1 = await cron('crm-secret');
    expect(r1.status).toBe(200);
    expect(r1.body.notified).toBe(1);
    const n = await prisma.notification.findMany({ where: { entityId: contractId } });
    expect(n).toHaveLength(1);
    expect(n[0]).toEqual(expect.objectContaining({ userId: managerId, type: 'SYSTEM', link: `/admin/crm/contracts/${contractId}` }));
    expect(n[0].title).toBe(`계약 만료 예정: 강남점 · 배경음악 서비스 (${plusDays(10)})`);
    const r2 = await cron('crm-secret');
    expect(r2.body.notified).toBe(0);
    expect(await prisma.notification.count({ where: { entityId: contractId } })).toBe(1);

    // 종료일이 바뀌면 다시 알림 / 담당자가 없으면 crm.write 권한자 전원
    await manager.patch(`/crm/contracts/${contractId}`, { endDate: plusDays(5), ownerId: null });
    const r3 = await cron('crm-secret');
    expect(r3.body.notified).toBe(1);
    const recipients = (await prisma.notification.findMany({ where: { entityId: contractId, title: { contains: plusDays(5) } } })).map((x) => x.userId);
    expect(recipients).toEqual(expect.arrayContaining([ownerId, managerId]));
    expect(recipients.length).toBeGreaterThanOrEqual(3); // owner, executive, manager
  });

  it('cron expires past contracts and auto-renews by billing cycle', async () => {
    process.env.CRON_SECRET = 'crm-secret';
    resetConfigCache();
    const expiring = await executive.post('/crm/contracts', { clientId: hqId, title: '만료될 계약', startDate: plusDays(-400), endDate: plusDays(-1), status: 'ACTIVE' });
    const renewing = await executive.post('/crm/contracts', {
      clientId: storeId, title: '자동 갱신 계약', startDate: plusDays(-100), endDate: plusDays(-2), status: 'ACTIVE', autoRenew: true, billingCycle: 'YEARLY',
    });
    const res = await cron('crm-secret');
    expect(res.status).toBe(200);
    expect(res.body.expired).toBe(1);
    expect(res.body.renewed).toBe(1);
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: expiring.body.id } })).status).toBe('EXPIRED');
    const renewed = await prisma.contract.findUniqueOrThrow({ where: { id: renewing.body.id } });
    expect(renewed.status).toBe('ACTIVE');
    const prev = new Date(`${plusDays(-2)}T00:00:00Z`);
    const expected = new Date(Date.UTC(prev.getUTCFullYear() + 1, prev.getUTCMonth(), Math.min(prev.getUTCDate(), new Date(Date.UTC(prev.getUTCFullYear() + 1, prev.getUTCMonth() + 1, 0)).getUTCDate())));
    expect(ymd(renewed.endDate!)).toBe(ymd(expected));
    const note = await prisma.clientActivity.findFirst({ where: { clientId: storeId, kind: 'NOTE', summary: { contains: '자동 갱신' } } });
    expect(note).not.toBeNull();
    // 다시 실행해도 그대로
    const again = await cron('crm-secret');
    expect(again.body).toEqual(expect.objectContaining({ expired: 0, renewed: 0 }));
    expect(await prisma.clientActivity.count({ where: { clientId: storeId, summary: { contains: '자동 갱신' } } })).toBe(1);
  });

  it('soft delete and restore', async () => {
    // 진행 중 계약이 있는 거래처는 삭제할 수 없다
    expect((await manager.del(`/crm/clients/${storeId}`)).status).toBe(409);
    const tmp = await manager.post('/crm/contracts', { clientId: hqId, title: '삭제할 계약', startDate: plusDays(0) });
    expect((await manager.del(`/crm/contracts/${tmp.body.id}`)).status).toBe(200);
    expect((await manager.get('/crm/contracts')).body.items.some((c: { id: string }) => c.id === tmp.body.id)).toBe(false);
    expect((await manager.get('/crm/contracts?deleted=true')).body.items.map((c: { id: string }) => c.id)).toEqual([tmp.body.id]);
    expect((await manager.post(`/crm/contracts/${tmp.body.id}/restore`)).status).toBe(201);
    expect((await manager.get(`/crm/contracts/${tmp.body.id}`)).body.deletedAt).toBeNull();

    const lead = await manager.post('/crm/clients', { name: '잠재 매장', status: 'LEAD', businessNumber: '2222222222' });
    expect((await manager.del(`/crm/clients/${lead.body.id}`)).status).toBe(200);
    expect((await manager.get('/crm/clients')).body.items.some((c: { id: string }) => c.id === lead.body.id)).toBe(false);
    expect((await manager.get('/crm/clients?deleted=true')).body.total).toBe(1);
    // 삭제된 거래처의 사업자번호는 다시 쓸 수 있고, 그 경우 복원은 막힌다
    const reuse = await manager.post('/crm/clients', { name: '새 매장', businessNumber: '222-22-22222' });
    expect(reuse.status).toBe(201);
    expect((await manager.post(`/crm/clients/${lead.body.id}/restore`)).status).toBe(409);
    await manager.del(`/crm/clients/${reuse.body.id}`);
    expect((await manager.post(`/crm/clients/${lead.body.id}/restore`)).status).toBe(201);
    expect(await prisma.auditLog.count({ where: { action: { in: ['crm.client.deleted', 'crm.client.restored', 'crm.contract.deleted', 'crm.contract.restored'] } } })).toBe(5);
  });

  it('CSV export of clients and contracts', async () => {
    const c = await manager.get('/crm/clients/export');
    expect(c.status).toBe(200);
    expect(c.headers['content-type']).toContain('text/csv; charset=utf-8');
    expect(c.headers['content-disposition']).toContain('attachment; filename="oogam-clients.csv"');
    expect(c.text.charCodeAt(0)).toBe(0xfeff);
    expect(c.text).toContain('거래처명,종류,상태,사업자등록번호');
    expect(c.text).toContain('123-45-67890');

    const m = await manager.get('/crm/contracts/export');
    expect(m.status).toBe(200);
    expect(m.headers['content-disposition']).toContain('oogam-contracts.csv');
    expect(m.text.split('\r\n')[0]).not.toContain('금액');
    const e = await executive.get('/crm/contracts/export');
    expect(e.text.split('\r\n')[0]).toContain('금액');
    expect(e.text).toContain('1200000.50');
    expect(await prisma.auditLog.count({ where: { action: { in: ['crm.client.exported', 'crm.contract.exported'] } } })).toBe(3);
  });

  it('finance transactions can be linked to a client (finance.read sees totals)', async () => {
    const t1 = await executive.post('/finance/transactions', { txDate: plusDays(0), type: 'REVENUE', description: '월 이용료', supplyAmount: '100000', vatAmount: '10000', clientId: storeId });
    expect(t1.status).toBe(201);
    expect(t1.body.client).toEqual({ id: storeId, name: '강남점' });
    await executive.post('/finance/transactions', { txDate: plusDays(0), type: 'EXPENSE', description: '설치비', supplyAmount: '30000.10', clientId: storeId });
    const opts = await executive.get('/finance/client-options');
    expect(opts.body.map((o: { id: string }) => o.id)).toContain(storeId);
    const d = await executive.get(`/crm/clients/${storeId}`);
    expect(d.body.finance).toEqual(expect.objectContaining({ count: 2, revenue: '110000.00', expense: '30000.10', net: '79999.90' }));
    expect((await executive.get(`/finance/transactions?clientId=${storeId}`)).body.total).toBe(2);
  });

  it('contract files attach via files(targetType=CONTRACT) with crm permissions', async () => {
    const up = await manager.agent.post('/api/v1/files').set('X-CSRF-Token', manager.csrf)
      .field('targetType', 'CONTRACT').field('targetId', contractId)
      .attach('file', Buffer.from('%PDF-1.4\n%test\n'), { filename: '계약서.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const detail = await executive.get(`/crm/contracts/${contractId}`);
    expect(detail.body.files.map((f: { id: string }) => f.id)).toContain(up.body.id);
    expect((await employee.get(`/files?targetType=CONTRACT&targetId=${contractId}`)).status).toBe(404);
  });

  it('organization isolation', async () => {
    const other = await prisma.organization.create({ data: { name: '타사', slug: `other-${Date.now()}` } });
    const foreign = await prisma.client.create({ data: { organizationId: other.id, name: '타사 거래처', businessNumber: '1234567890', createdById: ownerId } });
    const fc = await prisma.contract.create({ data: { organizationId: other.id, clientId: foreign.id, title: '타사 계약', startDate: new Date(), createdById: ownerId } });
    expect((await owner.get(`/crm/clients/${foreign.id}`)).status).toBe(404);
    expect((await owner.get(`/crm/contracts/${fc.id}`)).status).toBe(404);
    expect((await owner.patch(`/crm/clients/${foreign.id}`, { name: 'x' })).status).toBe(404);
    expect((await owner.post('/crm/contracts', { clientId: foreign.id, title: 'x', startDate: plusDays(0) })).status).toBe(400);
    expect((await owner.post('/crm/clients', { name: 'x', parentId: foreign.id })).status).toBe(400);
    expect((await owner.get('/crm/clients')).body.items.some((c: { id: string }) => c.id === foreign.id)).toBe(false);
    // 다른 조직의 같은 사업자번호는 충돌하지 않는다 (위에서 이미 생성됨)
    expect(foreign.businessNumber).toBe('1234567890');
  });
});
