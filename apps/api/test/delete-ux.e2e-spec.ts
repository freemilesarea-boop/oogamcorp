import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 삭제 UX 보강: 데이터베이스 휴지통·복원, 행 일괄 삭제·되돌리기, 미사용 결재 양식 삭제, 사업 구분 삭제 */
describe('Delete & restore', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let employee: Client;
  let guest: Client;
  let leadId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' });
    const l = await createUser(orgId, 'MANAGER', { departmentName: '테크' });
    const g = await createUser(orgId, 'GUEST');
    leadId = l.id;
    employee = await login(app, e.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('database trash', () => {
    let dbId: string;

    it('deletes to trash, hides it, and restores with rows intact', async () => {
      dbId = (await employee.post('/databases', { name: '거래처' })).body.id;
      await employee.post(`/databases/${dbId}/rows`, { cells: {} });
      expect((await employee.del(`/databases/${dbId}`)).status).toBe(200);
      expect((await employee.get(`/databases/${dbId}`)).status).toBe(404);
      const list = await employee.get('/databases');
      expect(list.body.items.map((d: { id: string }) => d.id)).not.toContain(dbId);

      const trash = await employee.get('/databases/trash');
      expect(trash.status).toBe(200);
      expect(trash.body).toEqual([expect.objectContaining({ id: dbId, name: '거래처', rowCount: 1 })]);
      // databases.write 가 없는 사용자는 휴지통도 복원도 불가
      const g = await guest.get('/databases/trash');
      expect(g.status === 403 || (g.status === 200 && g.body.length === 0)).toBe(true);
      expect([403, 404]).toContain((await guest.post(`/databases/${dbId}/restore`, {})).status);

      expect((await employee.post(`/databases/${dbId}/restore`, {})).status).toBe(201);
      const back = await employee.get(`/databases/${dbId}`);
      expect(back.status).toBe(200);
      expect(back.body.rowCount).toBe(1);
      expect((await employee.get('/databases/trash')).body).toEqual([]);
      expect((await employee.post(`/databases/${dbId}/restore`, {})).status).toBe(404);
      expect(await prisma.auditLog.count({ where: { action: 'database.restored', entityId: dbId } })).toBe(1);
    });

    it('bulk-deletes rows and restores them (undo)', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) ids.push((await employee.post(`/databases/${dbId}/rows`, { cells: {} })).body.id);
      const other = (await employee.post('/databases', { name: '다른 DB' })).body.id;
      const foreign = (await employee.post(`/databases/${other}/rows`, { cells: {} })).body.id;

      expect((await employee.post(`/databases/${dbId}/rows/bulk-delete`, { ids: [ids[0], foreign] })).status).toBe(400);
      expect((await employee.post(`/databases/${dbId}/rows/bulk-delete`, { ids: [] })).status).toBe(400);
      expect((await guest.post(`/databases/${dbId}/rows/bulk-delete`, { ids })).status).toBe(403);

      const del = await employee.post(`/databases/${dbId}/rows/bulk-delete`, { ids });
      expect(del.status).toBe(201);
      expect(del.body.count).toBe(3);
      expect((await employee.get(`/databases/${dbId}/rows`)).body.total).toBe(1);
      // 이미 삭제된 행을 다시 지우면 거절
      expect((await employee.post(`/databases/${dbId}/rows/bulk-delete`, { ids: [ids[0]] })).status).toBe(400);

      const res = await employee.post(`/databases/${dbId}/rows/restore`, { ids: [...ids, foreign] });
      expect(res.status).toBe(201);
      expect(res.body.count).toBe(3); // 다른 DB 의 행은 건드리지 않음
      expect((await employee.get(`/databases/${dbId}/rows`)).body.total).toBe(4);
      expect((await employee.post(`/databases/${dbId}/rows/restore`, { ids })).status).toBe(404);
    });
  });

  describe('approval templates', () => {
    it('deletes an unused template, refuses one already used', async () => {
      const unused = (await owner.post('/approvals/settings/templates', { name: '안 쓰는 양식' })).body.id;
      const used = (await owner.post('/approvals/settings/templates', { name: '쓴 양식' })).body.id;
      expect((await employee.post('/approvals', { templateId: used, type: 'GENERAL', title: '품의', content: '내용', approverIds: [leadId] })).status).toBe(201);

      expect((await employee.del(`/approvals/settings/templates/${unused}`)).status).toBe(403);
      expect((await owner.del(`/approvals/settings/templates/${unused}`)).status).toBe(200);
      expect(await prisma.approvalTemplate.count({ where: { id: unused } })).toBe(0);

      const refused = await owner.del(`/approvals/settings/templates/${used}`);
      expect(refused.status).toBe(409);
      expect(refused.body.message).toContain('사용 중지');
      expect(await prisma.approvalTemplate.count({ where: { id: used } })).toBe(1);
    });
  });

  describe('business units', () => {
    it('deletes an unused unit and deactivates a used one', async () => {
      const a = (await owner.post('/finance/business-units', { name: '미사용', code: 'UNUSED' })).body.id;
      const b = (await owner.post('/finance/business-units', { name: '사용', code: 'USED' })).body.id;
      await prisma.budget.create({
        data: { organizationId: orgId, businessUnitId: b, name: '예산', fiscalYear: 2026, createdById: (await prisma.user.findFirstOrThrow({ where: { email: 'owner@test.oogam' } })).id },
      });
      expect((await owner.del(`/finance/business-units/${a}`)).body).toMatchObject({ ok: true, deactivated: false });
      expect(await prisma.businessUnit.count({ where: { id: a } })).toBe(0);
      expect((await owner.del(`/finance/business-units/${b}`)).body).toMatchObject({ ok: true, deactivated: true });
      expect((await prisma.businessUnit.findUniqueOrThrow({ where: { id: b } })).isActive).toBe(false);
    });
  });
});
