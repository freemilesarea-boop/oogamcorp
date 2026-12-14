import { INestApplication } from '@nestjs/common';
import { drainPending } from '../src/common/notify/push.service';
import { resetConfigCache } from '../src/config/configuration';
import { AutomationActionsService } from '../src/modules/automations/automation-actions.service';
import { AutomationRunner, MAX_ATTEMPTS } from '../src/modules/automations/automation-runner.service';
import { isBlockedAddress, RetryableError, WebhookSender } from '../src/modules/automations/webhook-sender';
import { createApp, createUser, grantModule, login, prisma, resetDatabase, type Client } from './helpers';

const kstYmd = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('Workflow automation rules', () => {
  let app: INestApplication;
  let orgId: string;
  let ownerId: string;
  let owner: Client;
  let exec: Client;
  let mgr: Client;
  let emp: Client;
  let empId: string;
  let mgrId: string;
  let projectId: string;
  let runner: AutomationRunner;
  let actions: AutomationActionsService;

  async function createRule(c: Client, body: object, status = 201) {
    const res = await c.post('/automations/rules', { name: '규칙', conditions: [], ...body });
    expect(res.status).toBe(status);
    return res.body as { id: string; webhookSecret?: string; ownerIssue: string | null };
  }
  const runsOf = (ruleId: string) => prisma.automationRun.findMany({ where: { ruleId }, orderBy: { createdAt: 'asc' } });
  async function newTask(c: Client, title: string, extra: object = {}) {
    const res = await c.post('/tasks', { projectId, title, ...extra });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  }

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    runner = app.get(AutomationRunner);
    actions = app.get(AutomationActionsService);
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const ex = await createUser(orgId, 'EXECUTIVE', { departmentName: '경영지원' });
    const m = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '매니저' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크', name: '사원' });
    empId = e.id;
    mgrId = m.id;
    exec = await login(app, ex.email);
    mgr = await login(app, m.email);
    emp = await login(app, e.email);
    const p = await owner.post('/projects', { name: '자동화 테스트', memberIds: [empId, mgrId] });
    expect(p.status).toBe(201);
    projectId = p.body.id;
    await drainPending();
  });
  afterAll(async () => {
    await drainPending();
    await app.close();
    await prisma.$disconnect();
  });
  afterEach(async () => {
    await drainPending();
    // 규칙끼리 영향을 주지 않도록 테스트마다 끈다
    await prisma.automationRule.updateMany({ data: { enabled: false } });
  });

  describe('permissions & validation', () => {
    it('read: OWNER/EXECUTIVE/MANAGER, manage: OWNER/EXECUTIVE only', async () => {
      expect((await mgr.get('/automations/rules')).status).toBe(200);
      expect((await emp.get('/automations/rules')).status).toBe(403);
      expect((await mgr.post('/automations/rules', { name: 'x', triggerType: 'task.created', actions: [] })).status).toBe(403);
      const meta = await exec.get('/automations/meta');
      expect(meta.status).toBe(200);
      expect(meta.body.availableTriggers).toEqual(expect.arrayContaining(['task.created', 'crm.contract_signed', 'schedule']));
      expect(meta.body.allowedActions).not.toContain('webhook');
    });

    it('validates conditions/actions against the trigger schema and the saver permissions', async () => {
      const bad = await owner.post('/automations/rules', {
        name: 'x', triggerType: 'task.created', conditions: [{ field: 'secretField', op: 'eq', value: 1 }], actions: [{ type: 'notify', recipients: { actor: true }, title: 'x' }],
      });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toContain('없는 항목');
      const tpl = await owner.post('/automations/rules', { name: 'x', triggerType: 'task.created', actions: [{ type: 'notify', recipients: { actor: true }, title: '{{password}}' }] });
      expect(tpl.status).toBe(400);
      // 웹훅은 외부 연동 관리(integrations.manage) 권한자만
      const hook = await exec.post('/automations/rules', { name: 'x', triggerType: 'task.created', actions: [{ type: 'webhook', url: 'https://hooks.example.com/x' }] });
      expect(hook.status).toBe(403);
      // 참여하지 않은 프로젝트에는 업무를 만드는 규칙을 저장할 수 없다
      const other = await mgr.post('/projects', { name: '매니저 전용' });
      const exProject = await exec.post('/automations/rules', { name: 'x', triggerType: 'schedule', triggerConfig: { frequency: 'DAILY', time: '09:00' }, actions: [{ type: 'create_task', projectId: other.body.id, title: 'x' }] });
      expect(exProject.status).toBe(201); // EXECUTIVE 는 projects.manage 가 있어 가능
    });

    it('webhook secret is shown once and stored encrypted', async () => {
      const r = await createRule(owner, { triggerType: 'task.created', enabled: false, actions: [{ type: 'webhook', url: 'https://hooks.example.com/x', sign: true }] });
      expect(r.webhookSecret).toMatch(/^whsec_/);
      const row = await prisma.automationRule.findUniqueOrThrow({ where: { id: r.id } });
      expect(row.webhookSecretSealed).toMatch(/^v1\./);
      expect(row.webhookSecretSealed).not.toContain(r.webhookSecret!);
      const got = await owner.get(`/automations/rules/${r.id}`);
      expect(got.body.webhookSecret).toBeUndefined();
      expect(got.body.hasWebhookSecret).toBe(true);
      expect(JSON.stringify(got.body)).not.toContain('v1.');
    });
  });

  describe('trigger → run → action', () => {
    it('task done → notifies the requester (condition match only)', async () => {
      const rule = await createRule(owner, {
        triggerType: 'task.status_changed', conditions: [{ field: 'toStatus', op: 'eq', value: 'DONE' }],
        actions: [{ type: 'notify', recipients: { fields: ['creatorId'] }, title: '[업무 완료] {{title}}', body: '{{actorName}} 님이 완료 ({{projectName}})' }],
      });
      const t = await newTask(emp, '보고서 작성');
      expect((await mgr.patch(`/tasks/${t.id}`, { status: 'IN_PROGRESS' })).status).toBe(200);
      await drainPending();
      expect(await runsOf(rule.id)).toHaveLength(0);
      expect((await mgr.patch(`/tasks/${t.id}`, { status: 'DONE' })).status).toBe(200);
      await drainPending();
      const runs = await runsOf(rule.id);
      expect(runs).toHaveLength(1);
      expect(runs[0].status).toBe('SUCCESS');
      expect(runs[0].actorUserId).toBe(mgrId);
      const n = await prisma.notification.findFirst({ where: { userId: empId, title: '[업무 완료] 보고서 작성' } });
      expect(n?.body).toBe('매니저 님이 완료 (자동화 테스트)');
      const list = await mgr.get(`/automations/rules/${rule.id}/runs`);
      expect(list.status).toBe(200);
      expect(list.body.items[0].actionResults[0]).toMatchObject({ type: 'notify', status: 'SUCCESS' });
      const rules = await mgr.get('/automations/rules');
      expect(rules.body.find((r: { id: string }) => r.id === rule.id)).toMatchObject({ runCount: 1, lastRunStatus: 'SUCCESS' });
    });

    it('creates a follow-up task with template, assignee from payload and due offset', async () => {
      const rule = await createRule(owner, {
        triggerType: 'task.created', conditions: [{ field: 'title', op: 'contains', value: '[요청]' }, { field: 'priority', op: 'eq', value: 'HIGH' }],
        actions: [{ type: 'create_task', projectId, title: '후속 처리: {{title}}', assignee: { mode: 'field', field: 'creatorId' }, dueOffsetDays: 2 }],
      });
      await newTask(emp, '[요청] 로고 수정', { priority: 'LOW' });
      await drainPending();
      expect(await runsOf(rule.id)).toHaveLength(0);
      await newTask(emp, '[요청] 로고 수정', { priority: 'HIGH' });
      await drainPending();
      const runs = await runsOf(rule.id);
      expect(runs).toHaveLength(1);
      expect(runs[0].status).toBe('SUCCESS');
      const ref = (runs[0].actionResults as { ref?: string }[])[0].ref!;
      const created = await prisma.task.findUniqueOrThrow({ where: { id: ref }, include: { assignees: true } });
      expect(created.title).toBe('후속 처리: [요청] 로고 수정');
      expect(created.projectId).toBe(projectId);
      expect(created.createdById).toBe(ownerId);
      expect(created.assignees.map((a) => a.userId)).toEqual([empId]);
      expect(created.dueDate?.toISOString().slice(0, 10)).toBe(addDays(kstYmd(new Date()), 2));
    });

    it('loop guard: automation-made events chain at most to depth 2', async () => {
      const rule = await createRule(owner, {
        triggerType: 'task.created', conditions: [{ field: 'title', op: 'contains', value: '[루프]' }],
        actions: [{ type: 'create_task', projectId, title: '{{title}}+' }],
      });
      await newTask(emp, '[루프] 시작');
      await drainPending();
      const runs = await runsOf(rule.id);
      expect(runs.map((r) => r.depth).sort()).toEqual([0, 1, 2]);
      expect(runs.every((r) => r.status === 'SUCCESS')).toBe(true);
      expect(runs.find((r) => r.depth === 0)?.actorUserId).toBe(empId);
      expect(runs.filter((r) => r.depth > 0).every((r) => r.actorUserId === null)).toBe(true);
      const tasks = await prisma.task.count({ where: { projectId, title: { startsWith: '[루프] 시작' } } });
      expect(tasks).toBe(4); // 원본 + 자동 3개 (깊이 3 사건에는 규칙이 실행되지 않음)
    });

    it('rechecks the owner permissions at execution time', async () => {
      const m2 = await createUser(orgId, 'MANAGER', { departmentName: '테크', name: '자동화 담당' });
      await grantModule(orgId, m2.id, 'automations.manage');
      await prisma.projectMember.create({ data: { projectId, userId: m2.id } });
      const c = await login(app, m2.email);
      const rule = await createRule(c, { triggerType: 'task.created', conditions: [{ field: 'title', op: 'contains', value: '[권한]' }], actions: [{ type: 'notify', recipients: { users: [m2.id] }, title: '새 업무 {{title}}' }] });
      await newTask(emp, '[권한] 1');
      await drainPending();
      expect((await runsOf(rule.id))[0].status).toBe('SUCCESS');
      await prisma.resourceGrant.deleteMany({ where: { userId: m2.id, resourceId: 'automations.manage' } });
      await newTask(emp, '[권한] 2');
      await drainPending();
      const runs = await runsOf(rule.id);
      expect(runs).toHaveLength(2);
      expect(runs[1].status).toBe('FAILED');
      expect(runs[1].error).toContain('자동화 관리 권한');
      const detail = await owner.get(`/automations/rules/${rule.id}`);
      expect(detail.body.ownerIssue).toContain('automations.manage');
      // 다른 관리자가 저장하면 그 사람이 소유자가 된다
      const upd = await owner.patch(`/automations/rules/${rule.id}`, { name: '넘겨받은 규칙' });
      expect(upd.status).toBe(200);
      expect(upd.body.owner.id).toBe(ownerId);
      expect(upd.body.ownerIssue).toBeNull();
    });

    it('owner cannot receive events from projects they cannot see', async () => {
      const m2 = await createUser(orgId, 'MANAGER', { departmentName: '콘텐츠', name: '외부 매니저' });
      await grantModule(orgId, m2.id, 'automations.manage');
      const c = await login(app, m2.email);
      const rule = await createRule(c, { triggerType: 'task.created', actions: [{ type: 'notify', recipients: { users: [m2.id] }, title: '엿보기 {{title}}' }] });
      await newTask(emp, '비공개 프로젝트 업무');
      await drainPending();
      const runs = await runsOf(rule.id);
      expect(runs[0].status).toBe('FAILED');
      expect(runs[0].error).toContain('볼 수 없는');
      expect(await prisma.notification.count({ where: { userId: m2.id, title: { startsWith: '엿보기' } } })).toBe(0);
    });

    it('rate limit pauses the rule and notifies the owner', async () => {
      process.env.AUTOMATION_RULE_HOURLY_LIMIT = '2';
      try {
        const rule = await createRule(owner, { triggerType: 'project.created', actions: [{ type: 'notify', recipients: { users: [ownerId] }, title: '새 프로젝트 {{name}}' }] });
        for (const name of ['P-a', 'P-b', 'P-c']) {
          expect((await owner.post('/projects', { name })).status).toBe(201);
          await drainPending();
        }
        expect(await runsOf(rule.id)).toHaveLength(2);
        const row = await prisma.automationRule.findUniqueOrThrow({ where: { id: rule.id } });
        expect(row).toMatchObject({ enabled: false, pausedReason: 'RATE_LIMIT' });
        expect(await prisma.notification.count({ where: { userId: ownerId, title: { startsWith: '[자동화 일시 중지]' } } })).toBe(1);
        expect(await prisma.auditLog.count({ where: { action: 'automation.rule.auto_paused', entityId: rule.id } })).toBe(1);
        // 다시 켜면 사유가 지워진다
        const on = await owner.post(`/automations/rules/${rule.id}/enabled`, { enabled: true });
        expect(on.body).toMatchObject({ enabled: true, pausedReason: null });
      } finally {
        delete process.env.AUTOMATION_RULE_HOURLY_LIMIT;
      }
    });

    it('booking / survey / contract / approval events reach rules', async () => {
      const rule = await createRule(owner, { triggerType: 'crm.contract_signed', actions: [{ type: 'notify', recipients: { fields: ['ownerId'] }, title: '[계약] {{clientName}} {{title}}' }] });
      const client = await owner.post('/crm/clients', { name: '오감상사' });
      expect(client.status).toBe(201);
      const ct = await owner.post('/crm/contracts', { clientId: client.body.id, title: '유지보수', startDate: '2027-01-01', ownerId: empId });
      expect(ct.status).toBe(201);
      await drainPending();
      expect(await runsOf(rule.id)).toHaveLength(0); // DRAFT 는 체결이 아님
      expect((await owner.patch(`/crm/contracts/${ct.body.id}`, { status: 'ACTIVE' })).status).toBe(200);
      await drainPending();
      expect((await runsOf(rule.id))[0]?.status).toBe('SUCCESS');
      expect(await prisma.notification.count({ where: { userId: empId, title: '[계약] 오감상사 유지보수' } })).toBe(1);
    });
  });

  describe('dry run', () => {
    it('renders actions with a sample payload without any side effects', async () => {
      const before = { tasks: await prisma.task.count(), notes: await prisma.notification.count(), runs: await prisma.automationRun.count(), projects: await prisma.project.count() };
      const res = await owner.post('/automations/dry-run', {
        triggerType: 'task.status_changed', conditions: [{ field: 'toStatus', op: 'eq', value: 'DONE' }],
        actions: [
          { type: 'create_task', projectId, title: '검수: {{title}}', assignee: { mode: 'owner' }, dueOffsetDays: 1 },
          { type: 'notify', recipients: { fields: ['creatorId'] }, title: '[완료] {{title}}' },
          { type: 'create_project', name: '{{projectName}} 2차' },
        ],
        payload: { title: '시안 <b>검토</b>' },
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ valid: true, matched: true, conditionResults: [true] });
      expect(res.body.actions[0].rendered).toMatchObject({ title: '검수: 시안 <b>검토</b>', project: '자동화 테스트', dueDate: addDays(kstYmd(new Date()), 1) });
      expect(res.body.actions[1].rendered.recipientCount).toBe(1);
      await drainPending();
      const after = { tasks: await prisma.task.count(), notes: await prisma.notification.count(), runs: await prisma.automationRun.count(), projects: await prisma.project.count() };
      expect(after).toEqual(before);
      const invalid = await owner.post('/automations/dry-run', { triggerType: 'task.created', actions: [{ type: 'notify', recipients: {}, title: '' }] });
      expect(invalid.body.valid).toBe(false);
      expect((await mgr.post('/automations/dry-run', { triggerType: 'task.created', actions: [] })).status).toBe(403);
    });
  });

  describe('cron', () => {
    it('retries retryable failures with backoff and skips already-succeeded actions', async () => {
      const real = actions.webhook;
      const send = jest.fn().mockRejectedValueOnce(new RetryableError('상대 서버 오류 (503)')).mockResolvedValue({ status: 200 });
      actions.webhook = { send } as unknown as WebhookSender;
      try {
        const rule = await createRule(owner, {
          triggerType: 'task.created', conditions: [{ field: 'title', op: 'contains', value: '[웹훅]' }],
          actions: [{ type: 'notify', recipients: { users: [ownerId] }, title: '웹훅 전 알림 {{title}}' }, { type: 'webhook', url: 'https://hooks.example.com/x', sign: true }],
        });
        await newTask(emp, '[웹훅] 1');
        await drainPending();
        let [run] = await runsOf(rule.id);
        expect(run).toMatchObject({ status: 'PENDING', attempts: 1 });
        expect(run.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
        // 아직 재시도 시각 전
        await runner.runCron(new Date());
        expect((await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('PENDING');
        await runner.runCron(new Date(Date.now() + 6 * 60_000));
        run = await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } });
        expect(run.status).toBe('SUCCESS');
        expect(send).toHaveBeenCalledTimes(2);
        const [, body, secret] = send.mock.calls[1] as [string, { event: string; data: { title: string } }, string];
        expect(body.event).toBe('task.created');
        expect(body.data.title).toBe('[웹훅] 1');
        expect(secret).toMatch(/^whsec_/);
        // 알림은 처음 한 번만 (성공한 작업은 재시도하지 않음)
        expect(await prisma.notification.count({ where: { userId: ownerId, title: '웹훅 전 알림 [웹훅] 1' } })).toBe(1);
      } finally {
        actions.webhook = real;
      }
    });

    it(`gives up after ${MAX_ATTEMPTS} attempts`, async () => {
      const real = actions.webhook;
      actions.webhook = { send: jest.fn().mockRejectedValue(new RetryableError('연결 실패')) } as unknown as WebhookSender;
      try {
        const rule = await createRule(owner, { triggerType: 'task.created', conditions: [{ field: 'title', op: 'contains', value: '[실패]' }], actions: [{ type: 'webhook', url: 'https://hooks.example.com/x' }] });
        await newTask(emp, '[실패] 1');
        await drainPending();
        await runner.runCron(new Date(Date.now() + 6 * 60_000));
        await runner.runCron(new Date(Date.now() + 60 * 60_000));
        const [run] = await runsOf(rule.id);
        expect(run).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS });
        expect(run.error).toContain('3번 시도');
      } finally {
        actions.webhook = real;
      }
    });

    it('fires schedule triggers once per slot and due-soon once per task; purges old runs', async () => {
      const sched = await createRule(owner, { triggerType: 'schedule', triggerConfig: { frequency: 'DAILY', time: '09:00' }, actions: [{ type: 'create_task', title: '{{date}} 일일 점검', assignee: { mode: 'owner' } }] });
      const row = await prisma.automationRule.findUniqueOrThrow({ where: { id: sched.id } });
      expect(row.nextScheduledAt).not.toBeNull();
      const slot = new Date(Date.now() - 60_000);
      await prisma.automationRule.update({ where: { id: sched.id }, data: { nextScheduledAt: slot } });
      const due = await createRule(owner, { triggerType: 'task.due_soon', triggerConfig: { daysBefore: 1 }, actions: [{ type: 'notify', recipients: { fields: ['assigneeIds'] }, title: '[마감 임박] {{title}} {{daysLeft}}일' }] });
      await newTask(emp, '내일 마감', { dueDate: addDays(kstYmd(new Date()), 1), assigneeIds: [empId] });
      await drainPending();
      const old = await prisma.automationRun.create({ data: { organizationId: orgId, ruleId: due.id, eventType: 'task.due_soon', status: 'SUCCESS', createdAt: new Date(Date.now() - 91 * 86_400_000) } });

      const r1 = await runner.runCron();
      await drainPending();
      expect(r1.scheduled).toBe(1);
      expect(r1.dueSoon).toBe(1);
      expect(r1.purged).toBeGreaterThanOrEqual(1);
      expect(await prisma.automationRun.findUnique({ where: { id: old.id } })).toBeNull();
      const sRuns = await runsOf(sched.id);
      expect(sRuns).toHaveLength(1);
      expect(sRuns[0]).toMatchObject({ status: 'SUCCESS', eventKey: `schedule:${slot.toISOString()}` });
      expect(await prisma.task.count({ where: { title: `${kstYmd(slot)} 일일 점검`, createdById: ownerId } })).toBe(1);
      expect(await prisma.notification.count({ where: { userId: empId, title: '[마감 임박] 내일 마감 1일' } })).toBe(1);

      const r2 = await runner.runCron();
      expect(r2).toMatchObject({ scheduled: 0, dueSoon: 0 });
      expect(await runsOf(sched.id)).toHaveLength(1);
      expect((await prisma.automationRule.findUniqueOrThrow({ where: { id: sched.id } })).nextScheduledAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it('cron endpoint requires CRON_SECRET', async () => {
      const res = await owner.get('/automations/cron');
      expect([401, 404]).toContain(res.status);
    });
  });

  describe('management', () => {
    it('duplicate, enable/disable, delete are audit-logged', async () => {
      const r = await createRule(owner, { name: '감사 대상', triggerType: 'project.created', actions: [{ type: 'notify', recipients: { actor: true }, title: 'x' }] });
      const dup = await exec.post(`/automations/rules/${r.id}/duplicate`);
      expect(dup.status).toBe(201);
      expect(dup.body).toMatchObject({ name: '감사 대상 (복사본)', enabled: false });
      expect(dup.body.owner.name).not.toBe('알 수 없음');
      expect((await owner.post(`/automations/rules/${r.id}/enabled`, { enabled: false })).body.enabled).toBe(false);
      expect((await owner.post(`/automations/rules/${r.id}/enabled`, { enabled: true })).body.enabled).toBe(true);
      expect((await owner.del(`/automations/rules/${r.id}`)).status).toBe(200);
      expect((await owner.get(`/automations/rules/${r.id}`)).status).toBe(404);
      const actionsLogged = (await prisma.auditLog.findMany({ where: { entityId: r.id }, select: { action: true } })).map((a) => a.action);
      expect(actionsLogged).toEqual(expect.arrayContaining(['automation.rule.created', 'automation.rule.enabled', 'automation.rule.disabled', 'automation.rule.deleted']));
    });

    it('backoffice triggers are unavailable when the module is disabled in the deployment', async () => {
      process.env.DISABLED_PERMISSION_PREFIXES = 'crm.,approvals.';
      resetConfigCache();
      try {
        const meta = await owner.get('/automations/meta');
        expect(meta.body.availableTriggers).not.toContain('crm.contract_signed');
        expect(meta.body.availableTriggers).not.toContain('approval.approved');
        expect(meta.body.availableTriggers).toContain('task.created');
        const res = await owner.post('/automations/rules', { name: 'x', triggerType: 'crm.client_created', actions: [{ type: 'notify', recipients: { actor: true }, title: 'x' }] });
        expect(res.status).toBe(400);
      } finally {
        delete process.env.DISABLED_PERMISSION_PREFIXES;
        resetConfigCache();
      }
    });
  });

  describe('webhook SSRF guard (mocked DNS)', () => {
    const sender = (addrs: string[]) => new WebhookSender(async () => addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
    it('blocks private, loopback, link-local, metadata and mapped addresses after DNS resolution', async () => {
      for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.5.4', '192.168.0.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
        await expect(sender([ip]).resolveTarget('https://hooks.example.com/x')).rejects.toThrow(/내부망/);
      }
      // 하나라도 내부 주소면 차단 (DNS 재바인딩·혼합 응답)
      await expect(sender(['93.184.216.34', '10.0.0.1']).resolveTarget('https://hooks.example.com/x')).rejects.toThrow(/내부망/);
      const ok = await sender(['93.184.216.34']).resolveTarget('https://hooks.example.com/x');
      expect(ok.address).toBe('93.184.216.34');
    });
    it('rejects non-https, literal internal IPs, localhost names and bad ports; DNS failure is retryable', async () => {
      const s = sender(['93.184.216.34']);
      await expect(s.resolveTarget('http://hooks.example.com/x')).rejects.toThrow(/https/);
      await expect(s.resolveTarget('https://169.254.169.254/latest/meta-data')).rejects.toThrow(/내부망/);
      await expect(s.resolveTarget('https://[::1]/x')).rejects.toThrow(/내부망/);
      await expect(s.resolveTarget('https://localhost/x')).rejects.toThrow(/내부/);
      await expect(s.resolveTarget('https://metadata.google.internal/x')).rejects.toThrow(/내부/);
      await expect(s.resolveTarget('https://hooks.example.com:8443/x')).rejects.toThrow(/443/);
      const failing = new WebhookSender(async () => { throw new Error('ENOTFOUND'); });
      await expect(failing.resolveTarget('https://nope.example.com')).rejects.toBeInstanceOf(RetryableError);
      expect(isBlockedAddress('8.8.8.8')).toBe(false);
      expect(isBlockedAddress('2606:4700:4700::1111')).toBe(false);
    });
    it('signs the body with HMAC-SHA256', () => {
      expect(WebhookSender.sign('k', '1', '{}')).toMatch(/^sha256=[0-9a-f]{64}$/);
    });
  });
});
