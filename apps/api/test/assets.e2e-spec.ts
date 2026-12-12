import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { loadConfig, resetConfigCache } from '../src/config/configuration';
import { AssetCronService } from '../src/modules/assets/asset-cron.service';
import { drainPending } from '../src/common/notify/push.service';
import { SessionService } from '../src/common/auth/session.service';
import { CRON_JOBS } from '../src/modules/monitoring/cron-jobs';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

const KST = 9 * 3_600_000;
const kstToday = () => {
  const k = new Date(Date.now() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => ymd(new Date(kstToday().getTime() + n * 86_400_000));
const plusMonths = (n: number) => {
  const t = kstToday();
  return ymd(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + n, Math.min(t.getUTCDate(), 28))));
};

/** 11단계: 비품·자산 관리 */
describe('Assets (asset management)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let ownerId: string;
  let exec: Client;
  let execId: string;
  let manager: Client;
  let managerId: string;
  let employee: Client;
  let employeeId: string;
  let employee2: Client;
  let employee2Id: string;
  let nbId: string;
  let swId: string;
  let laptopId: string;

  const cron = (secret?: string) => {
    const r = request(app.getHttpServer()).get('/api/v1/assets/cron');
    return secret ? r.set('Authorization', `Bearer ${secret}`) : r;
  };
  const newLaptop = async (name = '맥북', extra: Record<string, unknown> = {}) => {
    const r = await exec.post('/assets', { categoryId: nbId, name, ...extra });
    expect(r.status).toBe(201);
    return r.body as { id: string; tag: string };
  };

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const e = await createUser(orgId, 'EXECUTIVE', { name: '이임원' });
    execId = e.id;
    const m = await createUser(orgId, 'MANAGER', { name: '박매니저' });
    managerId = m.id;
    const em = await createUser(orgId, 'EMPLOYEE', { name: '김직원' });
    employeeId = em.id;
    const em2 = await createUser(orgId, 'EMPLOYEE', { name: '최직원' });
    employee2Id = em2.id;
    exec = await login(app, e.email);
    manager = await login(app, m.email);
    employee = await login(app, em.email);
    employee2 = await login(app, em2.email);
  });
  afterAll(async () => {
    await drainPending();
    delete process.env.CRON_SECRET;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  it('permissions: employees 403, managers read-only, assets.manage required to write', async () => {
    expect((await employee.get('/assets')).status).toBe(403);
    expect((await employee.get('/assets/categories')).status).toBe(403);
    expect((await manager.get('/assets')).status).toBe(200);
    expect((await manager.post('/assets/categories', { name: '노트북', code: 'NB' })).status).toBe(403);
    expect((await manager.get('/assets/depreciation')).status).toBe(403);
  });

  it('categories: code is validated/unique and can not be renamed', async () => {
    expect((await exec.post('/assets/categories', { name: '잘못', code: 'n' })).status).toBe(400);
    const nb = await exec.post('/assets/categories', { name: '노트북', code: 'nb', usefulLifeMonths: 48, fields: [{ key: 'ram', label: '메모리', type: 'text' }] });
    expect(nb.status).toBe(201);
    expect(nb.body).toEqual(expect.objectContaining({ code: 'NB', usefulLifeMonths: 48, assetCount: 0 }));
    nbId = nb.body.id;
    expect((await exec.post('/assets/categories', { name: '노트북2', code: 'NB' })).status).toBe(409);
    expect((await exec.post('/assets/categories', { name: '노트북', code: 'NB2' })).status).toBe(409);
    expect((await exec.patch(`/assets/categories/${nbId}`, { code: 'XX' })).status).toBe(400);
    const sw = await exec.post('/assets/categories', { name: '소프트웨어', code: 'SW', usefulLifeMonths: 12, isSoftware: true });
    swId = sw.body.id;
    expect(await prisma.auditLog.count({ where: { action: 'asset.category.created' } })).toBe(2);
  });

  it('creates assets with auto-numbered tags OG-<code>-NNNN; cost requires assets.cost and is redacted otherwise', async () => {
    const a = await exec.post('/assets', {
      categoryId: nbId, name: '맥북 프로 14', serialNumber: 'C02XK0ABCD', purchaseDate: plusMonths(-24), purchaseCost: '2400000', customFields: { ram: '32GB', bogus: 'x' },
    });
    expect(a.status).toBe(201);
    laptopId = a.body.id;
    expect(a.body.tag).toBe('OG-NB-0001');
    expect(a.body.customFields).toEqual({ ram: '32GB' });
    expect(a.body.purchaseCost).toBe('2400000.00');
    // 48개월 중 24개월 경과 → 장부가 절반
    expect(a.body.bookValue).toBe('1200000.00');
    expect((await newLaptop('맥북 에어')).tag).toBe('OG-NB-0002');

    // 소프트웨어가 아닌 분류에 라이선스 정보는 거절
    expect((await exec.post('/assets', { categoryId: nbId, name: 'x', licenseSeats: 3 })).status).toBe(400);

    const m = await manager.get(`/assets/${laptopId}`);
    expect(m.status).toBe(200);
    expect(m.body).not.toHaveProperty('purchaseCost');
    expect(m.body).not.toHaveProperty('bookValue');
    const list = await manager.get('/assets');
    expect(list.body.items[0]).not.toHaveProperty('purchaseCost');

    // assets.manage 는 있지만 assets.cost 가 없으면 구입가 입력 금지
    await grantModule(orgId, managerId, 'assets.manage');
    const noCost = await manager.post('/assets', { categoryId: nbId, name: '레노버', purchaseCost: '100' });
    expect(noCost.status).toBe(403);
    const ok = await manager.post('/assets', { categoryId: nbId, name: '레노버', tag: 'CUSTOM-1' });
    expect(ok.status).toBe(201);
    expect(ok.body.tag).toBe('CUSTOM-1');
    expect((await manager.post('/assets', { categoryId: nbId, name: '중복', tag: 'CUSTOM-1' })).status).toBe(409);
  });

  it('export CSV/XLSX includes cost columns only with assets.cost', async () => {
    const m = await manager.get('/assets/export?format=csv');
    expect(m.status).toBe(200);
    expect(m.headers['content-type']).toContain('text/csv');
    expect(m.text).toContain('자산번호');
    expect(m.text).not.toContain('구입가');
    const e = await exec.get('/assets/export?format=csv');
    expect(e.text).toContain('구입가');
    expect(e.text).toContain('2400000.00');
    const x = await exec.get('/assets/export?format=xlsx').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(x.status).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect(await prisma.auditLog.count({ where: { action: 'asset.exported' } })).toBe(3);
  });

  it('assign → employee sees it in 내 자산; double-assign is rejected', async () => {
    const r = await exec.post(`/assets/${laptopId}/assign`, { userId: employeeId, note: '입사 지급' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ASSIGNED');
    expect(r.body.assignee).toEqual(expect.objectContaining({ id: employeeId, name: '김직원' }));
    expect((await exec.post(`/assets/${laptopId}/assign`, { userId: employee2Id })).status).toBe(409);

    const mine = await employee.get('/assets/me');
    expect(mine.status).toBe(200);
    expect(mine.body.current.map((x: { asset: { id: string } }) => x.asset.id)).toEqual([laptopId]);
    expect(mine.body.current[0].asset).not.toHaveProperty('purchaseCost');
    expect((await employee.get(`/assets/me/${laptopId}`)).status).toBe(200);
    expect((await employee2.get('/assets/me')).body.current).toEqual([]);
    expect((await employee2.get(`/assets/me/${laptopId}`)).status).toBe(404);
    expect(await prisma.notification.count({ where: { userId: employeeId, title: { contains: '자산이 지급되었습니다' } } })).toBe(1);
    // 퇴직자·비구성원에게는 지급 불가
    const other = await newLaptop('다른 맥북');
    expect((await exec.post(`/assets/${other.id}/assign`, { userId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
  });

  it('concurrent double-assign: exactly one wins; DB partial unique index forbids two open assignments', async () => {
    const a = await newLaptop('경쟁 맥북');
    const results = await Promise.all([
      exec.post(`/assets/${a.id}/assign`, { userId: employeeId }),
      owner.post(`/assets/${a.id}/assign`, { userId: employee2Id }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.assetAssignment.count({ where: { assetId: a.id, returnedAt: null } })).toBe(1);

    // DB 수준: 열린 지급 기록 두 번째 삽입은 고유 인덱스 위반
    await expect(
      prisma.assetAssignment.create({ data: { organizationId: orgId, assetId: a.id, userId: ownerId, assignedById: ownerId } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    // 상태와 사용자 불일치도 DB 가 거절 (CHECK)
    await expect(prisma.asset.update({ where: { id: a.id }, data: { status: 'IN_STOCK' } })).rejects.toThrow();
  });

  it('transfer and return keep a complete history; open-assignment endpoint feeds offboarding', async () => {
    const open = await exec.get(`/assets/assignments/open?userId=${employeeId}`);
    expect(open.status).toBe(200);
    expect(open.body.map((x: { asset: { id: string } }) => x.asset.id)).toContain(laptopId);
    expect((await employee.get(`/assets/assignments/open?userId=${employeeId}`)).status).toBe(403);

    expect((await exec.post(`/assets/${laptopId}/transfer`, { userId: employeeId })).status).toBe(400);
    const t = await exec.post(`/assets/${laptopId}/transfer`, { userId: employee2Id, note: '부서 이동' });
    expect(t.status).toBe(200);
    expect(t.body.assigneeId).toBe(employee2Id);
    expect((await employee.get('/assets/me')).body.history.map((x: { asset: { id: string } }) => x.asset.id)).toContain(laptopId);
    expect((await employee2.get('/assets/me')).body.current.map((x: { asset: { id: string } }) => x.asset.id)).toContain(laptopId);

    expect((await exec.post(`/assets/${laptopId}/return`, { condition: 'BROKEN' })).status).toBe(400);
    const r = await exec.post(`/assets/${laptopId}/return`, { condition: 'DAMAGED', note: '화면 깨짐', nextStatus: 'IN_REPAIR' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('IN_REPAIR');
    expect(r.body.assigneeId).toBeNull();
    expect(r.body.assignments).toHaveLength(2);
    expect(r.body.assignments[0]).toEqual(expect.objectContaining({ returnCondition: 'DAMAGED', returnNote: '화면 깨짐' }));
    expect(r.body.assignments[1].returnNote).toContain('이관');
    expect((await exec.post(`/assets/${laptopId}/return`, { condition: 'GOOD' })).status).toBe(409);
    // 수리 중에는 바로 지급 불가 → 재고로 돌린 뒤 지급
    expect((await exec.post(`/assets/${laptopId}/assign`, { userId: employeeId })).status).toBe(409);
    expect((await exec.post(`/assets/${laptopId}/status`, { status: 'IN_STOCK' })).status).toBe(200);
    const actions = (await prisma.auditLog.findMany({ where: { entityId: laptopId }, select: { action: true } })).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['asset.created', 'asset.assigned', 'asset.transferred', 'asset.returned', 'asset.status_changed']));
  });

  it('offboarding checklist can add a 자산 반납 item (extraItems)', async () => {
    const res = await exec.post('/hr/checklists', {
      userId: employee2Id, kind: 'OFFBOARDING', startDate: plusDays(7),
      extraItems: [{ title: '자산 반납 (1건: OG-NB-0003)', assigneeRole: 'EMPLOYEE', dueOffsetDays: 0 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.items.map((i: { title: string }) => i.title)).toContain('자산 반납 (1건: OG-NB-0003)');
  });

  it('lost requires a reason and closes the open assignment; disposed is terminal', async () => {
    const a = await newLaptop('분실 맥북');
    await exec.post(`/assets/${a.id}/assign`, { userId: employeeId });
    expect((await exec.post(`/assets/${a.id}/status`, { status: 'LOST' })).status).toBe(400);
    expect((await exec.post(`/assets/${a.id}/status`, { status: 'IN_REPAIR' })).status).toBe(409);
    const lost = await exec.post(`/assets/${a.id}/status`, { status: 'LOST', reason: '출장 중 분실' });
    expect(lost.status).toBe(200);
    expect(lost.body).toEqual(expect.objectContaining({ status: 'LOST', assigneeId: null, statusReason: '출장 중 분실' }));
    expect(await prisma.assetAssignment.count({ where: { assetId: a.id, returnedAt: null } })).toBe(0);
    // 찾으면 재고로
    expect((await exec.post(`/assets/${a.id}/status`, { status: 'IN_STOCK' })).status).toBe(200);
    const d = await exec.post(`/assets/${a.id}/status`, { status: 'DISPOSED', reason: '노후' });
    expect(d.status).toBe(200);
    expect(d.body.disposedAt).toBeTruthy();
    expect((await exec.post(`/assets/${a.id}/status`, { status: 'IN_STOCK' })).status).toBe(409);
    expect((await exec.post(`/assets/${a.id}/assign`, { userId: employeeId })).status).toBe(409);
    expect((await exec.patch(`/assets/${a.id}`, { name: '되살리기' })).status).toBe(409);
    expect((await exec.post(`/assets/${a.id}/maintenance`, { date: plusDays(0), type: 'REPAIR' })).status).toBe(409);
    // 폐기 자산은 기본 목록에서 빠지고 status=DISPOSED 로 볼 수 있다
    expect((await exec.get('/assets')).body.items.map((x: { id: string }) => x.id)).not.toContain(a.id);
    expect((await exec.get('/assets?status=DISPOSED')).body.items.map((x: { id: string }) => x.id)).toContain(a.id);
    expect(await prisma.auditLog.count({ where: { action: { in: ['asset.lost', 'asset.disposed'] }, entityId: a.id } })).toBe(2);
    // 지급 이력이 있는 자산은 삭제 불가
    expect((await exec.del(`/assets/${a.id}`)).status).toBe(409);
  });

  it('maintenance logs drive next inspection date; cost is redacted without assets.cost', async () => {
    const r = await exec.post(`/assets/${laptopId}/maintenance`, { date: plusDays(-1), type: 'INSPECTION', cost: '50000', vendor: '애플 서비스', nextDueDate: plusDays(3) });
    expect(r.status).toBe(201);
    expect(r.body.nextInspectionDate).toBe(plusDays(3));
    expect(r.body.maintenances[0].cost).toBe('50000.00');
    expect(r.body.expiring.inspection).toBe(true);
    const m = await manager.get(`/assets/${laptopId}`);
    expect(m.body.maintenances[0]).not.toHaveProperty('cost');
    expect((await manager.post(`/assets/${laptopId}/maintenance`, { date: plusDays(0), type: 'REPAIR', cost: '1' })).status).toBe(403);
    expect((await exec.get('/assets?expiring=true')).body.items.map((x: { id: string }) => x.id)).toContain(laptopId);
    const del = await exec.del(`/assets/${laptopId}/maintenance/${r.body.maintenances[0].id}`);
    expect(del.status).toBe(200);
    expect(del.body.nextInspectionDate).toBeNull();
  });

  it('CSV import: preview validates (Korean headers), commit is all-or-nothing', async () => {
    const bad = [
      '자산명*,분류*,자산번호,시리얼번호,상태,사용자 이메일,구입일,구입가,라이선스 수량',
      '델 모니터,없는분류,,,재고,,,,',
      '로지텍,NB,CUSTOM-1,,재고,,2026-02-30,,',
      '오피스,소프트웨어,,,지급 중,,,,10',
      '구입가,NB,,,,,,1000,',
    ].join('\n');
    const p = await manager.post('/assets/import/preview', { csv: bad });
    expect(p.status).toBe(200);
    expect(p.body).toEqual(expect.objectContaining({ total: 4, valid: 0, invalid: 4 }));
    const errs = p.body.rows.map((r: { errors: string[] }) => r.errors.join(' '));
    expect(errs[0]).toContain('분류를 찾을 수 없습니다');
    expect(errs[1]).toContain('이미 사용 중인 자산번호');
    expect(errs[1]).toContain('구입일');
    expect(errs[2]).toContain('사용자 이메일이 필요');
    expect(errs[3]).toContain('구입가를 입력할 권한');
    const before = await prisma.asset.count();
    expect((await manager.post('/assets/import/commit', { csv: bad })).status).toBe(400);
    expect(await prisma.asset.count()).toBe(before);
    expect((await manager.post('/assets/import/preview', { csv: '이름만\nx' })).body.headerErrors.join(' ')).toContain('분류');

    const employeeEmail = (await prisma.user.findUniqueOrThrow({ where: { id: employeeId } })).email;
    const good = [
      '﻿자산명*,분류*,시리얼번호,상태,사용자 이메일,위치,구입일,구입가,보증 만료일,라이선스 만료일,라이선스 수량',
      `델 모니터 27,NB,SN-1,,,본사 3층,2026.01.05,,${plusDays(100)},,`,
      `"오피스, 365",SW,,,${employeeEmail},,,,,${plusDays(200)},25`,
    ].join('\r\n');
    const gp = await exec.post('/assets/import/preview', { csv: good });
    expect(gp.body).toEqual(expect.objectContaining({ valid: 2, invalid: 0 }));
    const c = await exec.post('/assets/import/commit', { csv: good });
    expect(c.status).toBe(201);
    expect(c.body).toEqual({ created: 2 });
    const sw = await prisma.asset.findFirstOrThrow({ where: { categoryId: swId } });
    expect(sw).toEqual(expect.objectContaining({ name: '오피스, 365', status: 'ASSIGNED', assigneeId: employeeId, licenseSeats: 25, tag: 'OG-SW-0001' }));
    expect(await prisma.assetAssignment.count({ where: { assetId: sw.id, returnedAt: null } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'asset.imported' } })).toBe(1);
    const tpl = await exec.get('/assets/import/template');
    expect(tpl.text).toContain('자산명*');
  });

  it('depreciation summary (assets.cost) totals by category', async () => {
    const r = await exec.get('/assets/depreciation');
    expect(r.status).toBe(200);
    expect(r.body).toEqual(expect.objectContaining({ count: 1, totalCost: '2400000.00', bookValue: '1200000.00' }));
    expect(r.body.byCategory).toEqual([expect.objectContaining({ categoryId: nbId, categoryName: '노트북', count: 1 })]);
    const s = await manager.get('/assets/stats');
    expect(s.status).toBe(200);
    expect(s.body.byStatus.DISPOSED).toBe(1);
  });

  it('labels: QR SVG for the asset detail URL (allowed origin only)', async () => {
    const r = await manager.get(`/assets/labels?ids=${laptopId}&origin=${encodeURIComponent('https://evil.example')}`);
    expect(r.status).toBe(200);
    expect(r.body[0].tag).toBe('OG-NB-0001');
    expect(r.body[0].svg).toContain('<svg');
    expect(r.body[0].url).toBe(`${loadConfig().webOrigins[0]}/admin/assets/${laptopId}`);
    expect((await manager.get('/assets/labels?ids=not-a-uuid')).status).toBe(400);
  });

  it('asset photos use the files module: assignee may view, other employees may not', async () => {
    const a = await newLaptop('사진 맥북');
    await exec.post(`/assets/${a.id}/assign`, { userId: employeeId });
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000050001a5f645400000000049454e44ae426082', 'hex');
    const up = await exec.agent.post('/api/v1/files').set('X-CSRF-Token', exec.csrf).field('targetType', 'ASSET').field('targetId', a.id)
      .attach('file', png, { filename: 'photo.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    expect((await exec.get(`/assets/${a.id}`)).body.files[0]).toEqual(expect.objectContaining({ id: up.body.id, isImage: true }));
    expect((await employee.get(`/files/${up.body.id}/download`)).status).toBe(200);
    expect([403, 404]).toContain((await employee2.get(`/files/${up.body.id}/download`)).status);
    const noManage = await manager.agent.post('/api/v1/files').set('X-CSRF-Token', manager.csrf).field('targetType', 'ASSET').field('targetId', a.id)
      .attach('file', png, { filename: 'p.png', contentType: 'image/png' });
    expect(noManage.status).toBe(201); // manager 는 이 테스트에서 assets.manage 를 부여받았다
  });

  it('daily alert cron: warranties/licenses at 30·7 days and due inspections, idempotent per item per threshold', async () => {
    expect((await cron('x')).status).toBe(404); // CRON_SECRET 미설정
    process.env.CRON_SECRET = 'cron-test';
    resetConfigCache();
    try {
      expect((await cron()).status).toBe(401);
      await prisma.notification.deleteMany({});
      const w = await newLaptop('보증 맥북', { warrantyEndDate: plusDays(20) });
      const lic = await exec.post('/assets', { categoryId: swId, name: '어도비', licenseExpiryDate: plusDays(5) });
      const insp = await newLaptop('점검 맥북');
      await exec.post(`/assets/${insp.id}/maintenance`, { date: plusDays(-180), type: 'INSPECTION', nextDueDate: plusDays(-1) });
      const far = await newLaptop('먼 보증', { warrantyEndDate: plusDays(90) });

      const r1 = await cron('cron-test');
      expect(r1.status).toBe(200);
      const titles = async (assetId: string) => (await prisma.notification.findMany({ where: { entityId: assetId, userId: execId } })).map((n) => n.title);
      expect(await titles(w.id)).toHaveLength(1);
      expect((await titles(w.id))[0]).toContain('보증 만료');
      // 5일 남은 라이선스: 30·7 기준을 한 번에 넘었지만 알림은 한 번
      expect(await titles(lic.body.id)).toHaveLength(1);
      expect(await titles(insp.id)).toHaveLength(1);
      expect(await titles(far.id)).toHaveLength(0);
      // 받는 사람: assets.manage 권한자 (직원 제외)
      expect(await prisma.notification.count({ where: { entityId: w.id, userId: ownerId } })).toBe(1);
      expect(await prisma.notification.count({ where: { entityId: w.id, userId: employeeId } })).toBe(0);

      // 재실행·동시 실행: 추가 알림 없음
      const again = await Promise.all([cron('cron-test'), cron('cron-test')]);
      expect(again.every((x) => x.status === 200 && x.body.notified === 0)).toBe(true);
      expect(await titles(w.id)).toHaveLength(1);

      // 같은 만료일에서 7일 기준을 새로 넘으면(14일 뒤 실행) 한 번 더, 재실행은 없음
      const svc = app.get(AssetCronService);
      const later = new Date(Date.now() + 14 * 86_400_000);
      expect((await svc.run(later)).notified).toBeGreaterThan(0);
      expect(await titles(w.id)).toHaveLength(2);
      await svc.run(later);
      expect(await titles(w.id)).toHaveLength(2);
      // 보증을 연장하면(만료일 변경) 새 기준으로 다시 알린다
      await exec.patch(`/assets/${w.id}`, { warrantyEndDate: plusDays(25) });
      await cron('cron-test');
      expect(await titles(w.id)).toHaveLength(3);

      // 폐기 자산은 알리지 않는다
      await exec.post(`/assets/${far.id}/status`, { status: 'DISPOSED', reason: '테스트' });
      await prisma.asset.update({ where: { id: far.id }, data: { warrantyEndDate: new Date(`${plusDays(3)}T00:00:00Z`) } });
      await cron('cron-test');
      expect(await titles(far.id)).toHaveLength(0);
      // 시스템 상태 화면의 크론 목록에 등록 (apps/web/vercel.json 과 같은 경로·주기)
      expect(CRON_JOBS.find((j) => j.key === 'assets')).toEqual(expect.objectContaining({ path: '/api/v1/assets/cron', schedule: '30 0 * * *' }));
    } finally {
      delete process.env.CRON_SECRET;
      resetConfigCache();
    }
  });

  it('unified search finds assets by tag/name/serial only with assets.read', async () => {
    const q = (s: string) => `/search?q=${encodeURIComponent(s)}&types=assets`;
    const m = await manager.get(q('C02XK0'));
    expect(m.status).toBe(200);
    const g = m.body.groups.find((x: { type: string }) => x.type === 'assets');
    expect(g.items[0]).toEqual(expect.objectContaining({ id: laptopId, href: `/admin/assets/${laptopId}` }));
    expect(JSON.stringify(g.items[0])).not.toContain('2400000');
    expect((await manager.get(q('OG-NB-0001'))).body.groups[0].items.map((i: { id: string }) => i.id)).toContain(laptopId);
    expect((await employee.get(q('C02XK0'))).body.groups).toEqual([]);
  });

  it('backoffice off (assets. disabled): permissions removed, 내 자산·cron 404, search excludes assets', async () => {
    process.env.CRON_SECRET = 'cron-test';
    resetConfigCache();
    // 세션 서비스는 앱 시작 시 읽은 설정을, 나머지(검색·크론·내 자산)는 현재 설정을 본다 — 둘 다 끈다
    const lists = [...new Set([loadConfig().disabledPermissionPrefixes, (app.get(SessionService) as unknown as { cfg: { disabledPermissionPrefixes: string[] } }).cfg.disabledPermissionPrefixes])];
    for (const l of lists) l.push('assets.');
    try {
      const ex2 = await login(app, (await prisma.user.findUniqueOrThrow({ where: { id: execId } })).email);
      expect((await ex2.get('/assets')).status).toBe(403);
      expect((await ex2.get('/auth/me')).body.permissions ?? []).not.toContain('assets.read');
      expect((await employee.get('/assets/me')).status).toBe(404);
      expect((await cron('cron-test')).status).toBe(404);
      expect((await ex2.get('/search?q=C02XK0&types=assets')).body.groups).toEqual([]);
    } finally {
      for (const l of lists) l.splice(l.indexOf('assets.'), 1);
      delete process.env.CRON_SECRET;
      resetConfigCache();
    }
  });

  it('serverless default disables assets. when the backoffice flag is off', () => {
    const saved = { ...process.env };
    try {
      delete process.env.DISABLED_PERMISSION_PREFIXES;
      delete process.env.NEXT_PUBLIC_BACKOFFICE_ENABLED;
      jest.isolateModules(() => {
        const mod = require('../src/serverless/env-defaults') as { backofficeEnabled: () => boolean };
        expect(mod.backofficeEnabled()).toBe(false);
      });
      expect(process.env.DISABLED_PERMISSION_PREFIXES?.split(',')).toContain('assets.');
    } finally {
      process.env = saved;
    }
  });
});
