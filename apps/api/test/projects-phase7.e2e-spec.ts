import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const ymd = (v: string | null) => (v ? v.slice(0, 10) : null);

describe('Projects phase 7 (gantt, recurrence, templates)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let manager: Client;
  let manager2: Client;
  let member: Client;
  let reader: Client;
  let outsider: Client;
  let memberId: string;
  let projectId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const m = await createUser(orgId, 'MANAGER', { departmentName: '테크' });
    const m2 = await createUser(orgId, 'MANAGER', { departmentName: '테크' });
    const mem = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' });
    const r = await createUser(orgId, 'EMPLOYEE', { departmentName: '테크' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠' });
    memberId = mem.id;
    manager = await login(app, m.email);
    manager2 = await login(app, m2.email);
    member = await login(app, mem.email);
    reader = await login(app, r.email);
    outsider = await login(app, o.email);
    const p = await manager.post('/projects', { name: '간트 프로젝트', key: 'GNT', startDate: '2026-11-01', endDate: '2026-11-30', memberIds: [memberId] });
    expect(p.status).toBe(201);
    projectId = p.body.id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const newTask = async (c: Client, body: object) => {
    const res = await c.post('/tasks', { projectId, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  describe('gantt & dependencies', () => {
    let a: string;
    let b: string;
    let c: string;

    beforeAll(async () => {
      a = await newTask(manager, { title: '설계', startDate: '2026-11-02', dueDate: '2026-11-06' });
      b = await newTask(manager, { title: '개발', startDate: '2026-11-09', dueDate: '2026-11-20' });
      c = await newTask(manager, { title: '배포', dueDate: '2026-11-25' });
    });

    it('rejects self and cyclic dependencies', async () => {
      expect((await manager.post(`/tasks/${b}/dependencies`, { dependsOnId: a })).status).toBe(201);
      expect((await manager.post(`/tasks/${c}/dependencies`, { dependsOnId: b })).status).toBe(201);
      const cyc = await manager.post(`/tasks/${a}/dependencies`, { dependsOnId: c });
      expect(cyc.status).toBe(400);
      expect(cyc.body.message).toContain('순환');
      expect((await manager.post(`/tasks/${a}/dependencies`, { dependsOnId: a })).status).toBe(400);
      // 중복 연결은 그대로 하나
      expect((await manager.post(`/tasks/${b}/dependencies`, { dependsOnId: a })).status).toBe(201);
      expect(await prisma.taskDependency.count({ where: { taskId: b } })).toBe(1);
    });

    it('returns gantt data with tasks, dependencies and access level', async () => {
      const g = await manager.get(`/projects/${projectId}/gantt`);
      expect(g.status).toBe(200);
      expect(g.body.access).toBe('manage');
      expect(g.body.tasks.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining([a, b, c]));
      expect(g.body.dependencies).toEqual(expect.arrayContaining([
        expect.objectContaining({ taskId: b, dependsOnId: a }),
        expect.objectContaining({ taskId: c, dependsOnId: b }),
      ]));
      const rg = await reader.get(`/projects/${projectId}/gantt`);
      expect(rg.status).toBe(200);
      expect(rg.body.access).toBe('view');
      expect((await outsider.get(`/projects/${projectId}/gantt`)).status).toBe(404);
    });

    it('moves bars via PATCH /tasks/:id and validates date order', async () => {
      const moved = await manager.patch(`/tasks/${b}`, { startDate: '2026-11-10', dueDate: '2026-11-21' });
      expect(moved.status).toBe(200);
      expect(ymd(moved.body.startDate)).toBe('2026-11-10');
      expect(ymd(moved.body.dueDate)).toBe('2026-11-21');
      // 오른쪽 끝만 끌기 (마감일만)
      expect((await manager.patch(`/tasks/${b}`, { dueDate: '2026-11-22' })).status).toBe(200);
      // 시작일이 마감일보다 늦어지는 변경은 거부
      expect((await manager.patch(`/tasks/${b}`, { startDate: '2026-11-23' })).status).toBe(400);
      expect((await manager.patch(`/tasks/${b}`, { startDate: '2026-11-25', dueDate: '2026-11-24' })).status).toBe(400);
      // 열람 권한만 있는 사용자는 일정 변경 불가
      expect((await reader.patch(`/tasks/${b}`, { startDate: '2026-11-11' })).status).toBe(403);
      expect((await reader.post(`/tasks/${b}/dependencies`, { dependsOnId: c })).status).toBe(403);
      const after = await prisma.task.findUniqueOrThrow({ where: { id: b } });
      expect(after.startDate?.toISOString().slice(0, 10)).toBe('2026-11-10');
    });

    it('removes a dependency', async () => {
      const dep = await prisma.taskDependency.findFirstOrThrow({ where: { taskId: c, dependsOnId: b } });
      expect((await reader.del(`/tasks/${c}/dependencies/${dep.id}`)).status).toBe(403);
      expect((await manager.del(`/tasks/${c}/dependencies/${dep.id}`)).status).toBe(200);
      expect(await prisma.taskDependency.count({ where: { id: dep.id } })).toBe(0);
    });
  });

  describe('recurring tasks', () => {
    it('validates the rule', async () => {
      expect((await manager.post('/tasks', { projectId, title: 'x', recurrence: { freq: 'WEEKLY', weekdays: [] } })).status).toBe(400);
      expect((await manager.post('/tasks', { projectId, title: 'x', recurrence: { freq: 'YEARLY' } })).status).toBe(400);
      expect((await manager.post('/tasks', { projectId, title: 'x', recurrence: { freq: 'MONTHLY', monthDay: 40 } })).status).toBe(400);
    });

    it('creates the next occurrence exactly once on completion', async () => {
      const id = await newTask(manager, {
        title: '주간 보고', description: '매주 작성', priority: 'HIGH', startDate: '2026-12-14', dueDate: '2026-12-14',
        assigneeIds: [memberId], checklist: [{ id: 'a', text: '초안', done: true }],
        recurrence: { freq: 'WEEKLY', weekdays: [1, 3] },
      });
      const done = await manager.patch(`/tasks/${id}`, { status: 'DONE' });
      expect(done.status).toBe(200);
      const series = () => prisma.task.findMany({ where: { recurrenceSourceId: id }, include: { assignees: true }, orderBy: { recurrenceDate: 'asc' } });
      let next = await series();
      expect(next).toHaveLength(1);
      expect(next[0].title).toBe('주간 보고');
      expect(next[0].description).toBe('매주 작성');
      expect(next[0].priority).toBe('HIGH');
      expect(next[0].status).toBe('TODO');
      expect(next[0].projectId).toBe(projectId);
      expect(next[0].dueDate?.toISOString().slice(0, 10)).toBe('2026-12-16');
      expect(next[0].startDate?.toISOString().slice(0, 10)).toBe('2026-12-16');
      expect(next[0].assignees.map((x) => x.userId)).toEqual([memberId]);
      expect(next[0].checklist).toEqual([{ id: 'a', text: '초안', done: false }]);
      expect(next[0].recurrence).toEqual({ freq: 'WEEKLY', interval: 1, weekdays: [1, 3] });

      // 이중 완료·재오픈 후 재완료·칸반 완료 모두 중복 생성 없음
      expect((await manager.patch(`/tasks/${id}`, { status: 'DONE' })).status).toBe(200);
      expect((await manager.patch(`/tasks/${id}`, { status: 'TODO' })).status).toBe(200);
      expect((await manager.patch(`/tasks/${id}`, { status: 'DONE' })).status).toBe(200);
      expect((await manager.patch(`/tasks/${id}`, { status: 'IN_PROGRESS' })).status).toBe(200);
      expect((await manager.post('/tasks/reorder', { items: [{ id, position: 1, status: 'DONE' }] })).status).toBe(201);
      expect(await series()).toHaveLength(1);

      // 담당자(멤버)가 다음 회차를 칸반에서 완료 → 그 다음 회차 (다음 주 월요일)
      expect((await member.post('/tasks/reorder', { items: [{ id: next[0].id, position: 1, status: 'DONE' }] })).status).toBe(201);
      next = await series();
      expect(next).toHaveLength(2);
      expect(next[1].dueDate?.toISOString().slice(0, 10)).toBe('2026-12-21');
    });

    it('stops when the rule is removed or past the end date', async () => {
      const id = await newTask(manager, { title: '일일 점검', dueDate: '2026-12-11', recurrence: { freq: 'DAILY', until: '2026-12-12' } });
      await manager.patch(`/tasks/${id}`, { status: 'DONE' });
      const n1 = await prisma.task.findFirstOrThrow({ where: { recurrenceSourceId: id } });
      expect(n1.dueDate?.toISOString().slice(0, 10)).toBe('2026-12-12');
      await manager.patch(`/tasks/${n1.id}`, { status: 'DONE' });
      expect(await prisma.task.count({ where: { recurrenceSourceId: id } })).toBe(1);

      const id2 = await newTask(manager, { title: '월간 정산', dueDate: '2026-12-25', recurrence: { freq: 'MONTHLY', monthDay: 25 } });
      const stopped = await manager.patch(`/tasks/${id2}`, { recurrence: null });
      expect(stopped.status).toBe(200);
      expect(stopped.body.recurrence).toBeNull();
      await manager.patch(`/tasks/${id2}`, { status: 'DONE' });
      expect(await prisma.task.count({ where: { recurrenceSourceId: id2 } })).toBe(0);
    });
  });

  describe('templates', () => {
    let taskTplId: string;
    let projectTplId: string;

    it('saves a task as a template (projects.write only)', async () => {
      const id = await newTask(manager, {
        title: '릴리스 체크', priority: 'URGENT', startDate: '2026-11-02', dueDate: '2026-11-05',
        checklist: [{ id: 'x', text: 'QA', done: true }],
      });
      await manager.post('/tasks', { parentId: id, title: '릴리스 노트' });
      expect((await member.post(`/projects/templates/from-task/${id}`, { name: '릴리스' })).status).toBe(403);
      expect((await outsider.post(`/projects/templates/from-task/${id}`, { name: '릴리스' })).status).toBe(403);
      const res = await manager.post(`/projects/templates/from-task/${id}`, { name: '릴리스' });
      expect(res.status).toBe(201);
      taskTplId = res.body.id;
      expect(res.body.content).toMatchObject({ title: '릴리스 체크', priority: 'URGENT', checklist: ['QA'], startOffsetDays: 0, dueOffsetDays: 3, subtasks: [{ title: '릴리스 노트' }] });
    });

    it('creates a task from a task template inside a project', async () => {
      const res = await member.post(`/projects/templates/${taskTplId}/apply`, { projectId, baseDate: '2027-01-04' });
      expect(res.status).toBe(201);
      const t = await prisma.task.findUniqueOrThrow({ where: { id: res.body.id }, include: { subtasks: true } });
      expect(t.title).toBe('릴리스 체크');
      expect(t.startDate?.toISOString().slice(0, 10)).toBe('2027-01-04');
      expect(t.dueDate?.toISOString().slice(0, 10)).toBe('2027-01-07');
      expect(t.checklist).toEqual([{ id: 'c1', text: 'QA', done: false }]);
      expect(t.subtasks.map((s) => s.title)).toEqual(['릴리스 노트']);
      // 열람 권한만 있는 사용자·외부 부서는 적용 불가
      expect((await reader.post(`/projects/templates/${taskTplId}/apply`, { projectId })).status).toBe(403);
      expect((await outsider.post(`/projects/templates/${taskTplId}/apply`, { projectId })).status).toBe(404);
    });

    it('saves a project as a template and creates a new project with shifted dates', async () => {
      const p = await manager.post('/projects', { name: '원본', key: 'SRC', startDate: '2026-11-01', endDate: '2026-11-30', memberIds: [memberId] });
      const src = p.body.id as string;
      const ms = await manager.post(`/projects/${src}/milestones`, { name: '오픈', dueDate: '2026-11-15' });
      const t1 = (await manager.post('/tasks', { projectId: src, title: '기획', startDate: '2026-11-01', dueDate: '2026-11-05', assigneeIds: [memberId], milestoneId: ms.body.id })).body.id;
      const t2 = (await manager.post('/tasks', { projectId: src, title: '구현', startDate: '2026-11-06', dueDate: '2026-11-14' })).body.id;
      await manager.post('/tasks', { parentId: t1, title: '요구사항 정리', dueDate: '2026-11-03' });
      await manager.post(`/tasks/${t2}/dependencies`, { dependsOnId: t1 });

      expect((await reader.post(`/projects/templates/from-project/${src}`, { name: 'x' })).status).toBe(403);
      const saved = await manager.post(`/projects/templates/from-project/${src}`, { name: '웹 구축 표준' });
      expect(saved.status).toBe(201);
      projectTplId = saved.body.id;
      expect(saved.body.kind).toBe('PROJECT');

      const list = await member.get('/projects/templates?kind=PROJECT');
      expect(list.status).toBe(200);
      expect(list.body.map((t: { id: string }) => t.id)).toContain(projectTplId);

      expect((await member.post(`/projects/templates/${projectTplId}/create-project`, { name: 'y', startDate: '2027-01-04' })).status).toBe(403);
      const created = await manager2.post(`/projects/templates/${projectTplId}/create-project`, { name: '새 웹 구축', key: 'NEW', startDate: '2027-01-04' });
      expect(created.status).toBe(201);
      const np = await prisma.project.findUniqueOrThrow({
        where: { id: created.body.id },
        include: { milestones: true, tasks: { include: { assignees: true, dependencies: true }, orderBy: { position: 'asc' } } },
      });
      // 2026-11-01 → 2027-01-04 (+64일)
      expect(np.startDate?.toISOString().slice(0, 10)).toBe('2027-01-04');
      expect(np.endDate?.toISOString().slice(0, 10)).toBe('2027-02-02');
      expect(np.milestones[0].dueDate?.toISOString().slice(0, 10)).toBe('2027-01-18');
      const byTitle = (s: string) => np.tasks.find((t) => t.title === s)!;
      expect(byTitle('기획').startDate?.toISOString().slice(0, 10)).toBe('2027-01-04');
      expect(byTitle('기획').dueDate?.toISOString().slice(0, 10)).toBe('2027-01-08');
      expect(byTitle('기획').milestoneId).toBe(np.milestones[0].id);
      expect(byTitle('구현').dueDate?.toISOString().slice(0, 10)).toBe('2027-01-17');
      expect(byTitle('요구사항 정리').parentId).toBe(byTitle('기획').id);
      expect(byTitle('요구사항 정리').dueDate?.toISOString().slice(0, 10)).toBe('2027-01-06');
      expect(byTitle('구현').dependencies.map((x) => x.dependsOnId)).toEqual([byTitle('기획').id]);
      expect(np.tasks.every((t) => t.assignees.length === 0)).toBe(true);
      expect(np.managerId).not.toBeNull();
    });

    it('restricts template deletion to the author or projects.manage', async () => {
      expect((await member.del(`/projects/templates/${projectTplId}`)).status).toBe(403);
      expect((await manager2.del(`/projects/templates/${projectTplId}`)).status).toBe(403);
      expect((await manager.del(`/projects/templates/${projectTplId}`)).status).toBe(200);
      expect((await manager2.del(`/projects/templates/${taskTplId}`)).status).toBe(403);
      expect((await owner.del(`/projects/templates/${taskTplId}`)).status).toBe(200);
      expect(await prisma.workTemplate.count({ where: { organizationId: orgId } })).toBe(0);
    });

    it('does not shadow project routes', async () => {
      expect((await manager.get(`/projects/${projectId}`)).status).toBe(200);
      expect((await manager.get('/projects/templates')).status).toBe(200);
    });
  });
});
