import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

describe('Meeting notes (회의록)', () => {
  let app: INestApplication;
  let orgId: string;
  let owner: Client;
  let lead: Client;
  let emp: Client;
  let other: Client;
  let guest: Client;
  let leadId: string;
  let empId: string;
  let otherId: string;
  let eventId: string;
  let noteId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    const l = await createUser(orgId, 'MANAGER', { departmentName: '마케팅', name: '마케팅팀장' });
    const e = await createUser(orgId, 'EMPLOYEE', { departmentName: '마케팅', name: '마케팅사원' });
    const o = await createUser(orgId, 'EMPLOYEE', { departmentName: '콘텐츠', name: '콘텐츠사원' });
    const g = await createUser(orgId, 'GUEST', { name: '게스트' });
    leadId = l.id;
    empId = e.id;
    otherId = o.id;
    lead = await login(app, l.email);
    emp = await login(app, e.email);
    other = await login(app, o.email);
    guest = await login(app, g.email);
    const start = new Date(Date.now() - 2 * 3_600_000);
    const ev = await prisma.calendarEvent.create({
      data: {
        organizationId: orgId, title: '주간 마케팅 회의', location: '3층 회의실', startAt: start, endAt: new Date(start.getTime() + 3_600_000),
        createdById: leadId, attendees: { create: [{ userId: empId }] },
      },
    });
    eventId = ev.id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('lists my calendar events and creates minutes from one (prefilled), once per event', async () => {
    const c = await emp.get('/meeting-notes/event-candidates');
    expect(c.status).toBe(200);
    expect(c.body).toEqual([expect.objectContaining({ id: eventId, title: '주간 마케팅 회의', attendeeCount: 1, noteId: null })]);
    expect((await other.get('/meeting-notes/event-candidates')).body).toEqual([]);
    expect((await other.post('/meeting-notes', { eventId })).status).toBe(404);

    const r = await emp.post('/meeting-notes', { eventId });
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(true);
    noteId = r.body.id;
    const d = (await emp.get(`/meeting-notes/${noteId}`)).body;
    expect(d).toEqual(expect.objectContaining({ title: '주간 마케팅 회의', location: '3층 회의실', status: 'DRAFT', visibility: 'ATTENDEES', canEdit: true, canDelete: true }));
    expect(d.attendees.map((a: { id: string }) => a.id).sort()).toEqual([leadId, empId].sort());
    expect((await lead.post('/meeting-notes', { eventId })).body).toEqual({ id: noteId, created: false });
    expect((await emp.get('/meeting-notes/event-candidates')).body[0].noteId).toBe(noteId);
    expect((await guest.post('/meeting-notes', {})).status).toBe(403);
  });

  it('attendees co-edit; conflicting saves are rejected; outsiders cannot see a draft', async () => {
    const d = (await lead.get(`/meeting-notes/${noteId}`)).body;
    const r = await lead.put(`/meeting-notes/${noteId}`, {
      baseUpdatedAt: d.updatedAt,
      agenda: '1. 12월 캠페인 결과\n2. 1월 계획',
      notes: '전환 25% 증가',
      decisions: '1월 예산 10% 증액',
      externalAttendees: '대행사 김OO',
      links: [{ label: '캠페인 리포트', url: 'https://ads.example.com/r' }],
      actionItems: [
        { text: '1월 광고안 작성', assigneeId: empId, dueDate: '2026-12-31' },
        { text: '예산 품의 올리기', assigneeId: leadId },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.actionItems.map((i: { text: string; dueDate: string | null }) => [i.text, i.dueDate])).toEqual([
      ['1월 광고안 작성', '2026-12-31'],
      ['예산 품의 올리기', null],
    ]);
    // 같은 기준 시각으로 또 저장하면 충돌
    const stale = await emp.put(`/meeting-notes/${noteId}`, { baseUpdatedAt: d.updatedAt, notes: 'x' });
    expect(stale.status).toBe(409);
    expect((await other.get(`/meeting-notes/${noteId}`)).status).toBe(404);
    expect((await other.put(`/meeting-notes/${noteId}`, { notes: 'x' })).status).toBe(404);
    expect((await emp.put(`/meeting-notes/${noteId}`, { attendeeIds: [otherId, 'b7a5c1c9-6d5f-4c55-9d3f-000000000000'] })).status).toBe(400);
    expect((await emp.put(`/meeting-notes/${noteId}`, { links: [{ label: 'x', url: 'javascript:alert(1)' }] })).status).toBe(400);
    // 작성자는 참석자 목록에서 빠지지 않는다
    const kept = await emp.put(`/meeting-notes/${noteId}`, { attendeeIds: [leadId] });
    expect(kept.body.attendees.map((a: { id: string }) => a.id).sort()).toEqual([leadId, empId].sort());
  });

  it('share notifies attendees; company visibility opens it to everyone; owner sees all', async () => {
    const s = await emp.post(`/meeting-notes/${noteId}/share`);
    expect(s.status).toBe(200);
    expect(s.body.status).toBe('SHARED');
    const n = await prisma.notification.findFirst({ where: { userId: leadId, entityId: noteId } });
    expect(n?.link).toBe(`/admin/meetings/${noteId}`);
    expect((await other.get(`/meeting-notes/${noteId}`)).status).toBe(404);
    expect((await owner.get(`/meeting-notes/${noteId}`)).status).toBe(200); // meetings.read_all

    await emp.put(`/meeting-notes/${noteId}`, { visibility: 'COMPANY' });
    const o = await other.get(`/meeting-notes/${noteId}`);
    expect(o.status).toBe(200);
    expect(o.body.canEdit).toBe(false);
    expect((await other.put(`/meeting-notes/${noteId}`, { notes: 'x' })).status).toBe(403);
    expect((await other.get('/meeting-notes?scope=all')).body.items.map((x: { id: string }) => x.id)).toContain(noteId);
    expect((await other.get('/meeting-notes')).body.items).toEqual([]);
    const search = await lead.get('/meeting-notes?q=' + encodeURIComponent('예산'));
    expect(search.body.items[0]).toEqual(expect.objectContaining({ id: noteId, actionCount: 2, actionDone: 0 }));

    // 공유 후 추가된 참석자만 새로 알림
    await emp.put(`/meeting-notes/${noteId}`, { attendeeIds: [leadId, otherId] });
    expect(await prisma.notification.count({ where: { userId: otherId, entityId: noteId } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: leadId, entityId: noteId } })).toBe(1);
  });

  it('action items become tasks for the assignee; task completion shows as done', async () => {
    const d = (await emp.get(`/meeting-notes/${noteId}`)).body;
    const first = d.actionItems[0];
    const one = await emp.post(`/meeting-notes/${noteId}/action-items/${first.id}/task`);
    expect(one.status).toBe(200);
    expect(one.body.created).toBe(1);
    const taskId = one.body.note.actionItems[0].task.id;
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, include: { assignees: true } });
    expect(task.title).toBe('1월 광고안 작성');
    expect(task.projectId).toBeNull();
    expect(task.description).toContain(`/admin/meetings/${noteId}`);
    expect(task.assignees.map((a) => a.userId)).toEqual([empId]);
    expect((await emp.post(`/meeting-notes/${noteId}/action-items/${first.id}/task`)).status).toBe(400);

    const all = await lead.post(`/meeting-notes/${noteId}/tasks`);
    expect(all.body.created).toBe(1);
    expect((await lead.post(`/meeting-notes/${noteId}/tasks`)).body.created).toBe(0);

    // 저장해도 업무 연결은 유지된다 (id 로 매칭)
    const cur = (await emp.get(`/meeting-notes/${noteId}`)).body;
    const saved = await emp.put(`/meeting-notes/${noteId}`, {
      actionItems: cur.actionItems.map((i: { id: string; text: string; assignee: { id: string } | null }) => ({ id: i.id, text: i.text, assigneeId: i.assignee?.id ?? null })),
    });
    expect(saved.body.actionItems.every((i: { task: unknown }) => i.task)).toBe(true);

    await prisma.task.update({ where: { id: taskId }, data: { status: 'DONE' } });
    const after = (await emp.get(`/meeting-notes/${noteId}`)).body;
    expect(after.actionItems[0].done).toBe(true);
    expect((await emp.get('/meeting-notes')).body.items[0].actionDone).toBe(1);
  });

  it('photos attach for attendees; only the creator deletes', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000050001a5f645400000000049454e44ae426082', 'hex');
    const up = await lead.agent.post('/api/v1/files').set('X-CSRF-Token', lead.csrf).field('targetType', 'MEETING_NOTE').field('targetId', noteId)
      .attach('file', png, { filename: 'board.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    const d = await emp.get(`/meeting-notes/${noteId}`);
    expect(d.body.attachments[0]).toEqual(expect.objectContaining({ id: up.body.id, isImage: true }));
    expect((await lead.del(`/meeting-notes/${noteId}`)).status).toBe(403);
    expect((await emp.del(`/meeting-notes/${noteId}`)).status).toBe(200);
    expect((await lead.get(`/meeting-notes/${noteId}`)).status).toBe(404);
  });

  it('creates a blank note without an event', async () => {
    const r = await other.post('/meeting-notes', { title: '콘텐츠 기획 회의', meetingAt: '2026-12-15T05:00:00.000Z' });
    const d = (await other.get(`/meeting-notes/${r.body.id}`)).body;
    expect(d).toEqual(expect.objectContaining({ title: '콘텐츠 기획 회의', eventId: null }));
    expect(d.attendees.map((a: { id: string }) => a.id)).toEqual([otherId]);
    expect((await other.put(`/meeting-notes/${r.body.id}`, { meetingAt: '2026-12-15T05:00:00.000Z', endAt: '2026-12-15T04:00:00.000Z' })).status).toBe(400);
  });
});
