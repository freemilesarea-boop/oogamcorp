import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

describe('Messenger (사내 메신저) — 권한·보안', () => {
  let app: INestApplication;
  let orgId: string;
  let alice: Client; // 매니저
  let bob: Client; // 직원
  let carol: Client; // 직원 (제3자)
  let boss: Client; // 최고관리자
  let guest: Client; // 게스트
  const id: Record<string, string> = {};
  let dmId: string;
  let channelId: string;
  let privateId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const users = {
      alice: await createUser(orgId, 'MANAGER', { name: '앨리스' }),
      bob: await createUser(orgId, 'EMPLOYEE', { name: '밥' }),
      carol: await createUser(orgId, 'EMPLOYEE', { name: '캐럴' }),
      boss: await createUser(orgId, 'OWNER', { name: '대표' }),
      guest: await createUser(orgId, 'GUEST', { name: '외주' }),
    };
    for (const [k, u] of Object.entries(users)) id[k] = u.id;
    alice = await login(app, users.alice.email);
    bob = await login(app, users.bob.email);
    carol = await login(app, users.carol.email);
    boss = await login(app, users.boss.email);
    guest = await login(app, users.guest.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const upload = (c: Client, roomId: string, text: string, name = 'memo.txt') =>
    c.agent.post('/api/v1/files').set('X-CSRF-Token', c.csrf)
      .field('targetType', 'CHAT_ROOM').field('targetId', roomId)
      .attach('file', Buffer.from(text), { filename: name, contentType: 'text/plain' });

  it('creates the company-wide channel and auto-joins staff (not guests)', async () => {
    const rooms = (await alice.get('/messenger/rooms').expect(200)).body;
    const all = rooms.find((r: { isDefault: boolean }) => r.isDefault);
    expect(all).toMatchObject({ type: 'CHANNEL', name: '전체' });
    expect((await bob.get('/messenger/rooms').expect(200)).body.some((r: { id: string }) => r.id === all.id)).toBe(true);
    expect((await guest.get('/messenger/rooms').expect(200)).body).toEqual([]);
    await guest.get(`/messenger/rooms/${all.id}`).expect(404);
    await guest.get(`/messenger/rooms/${all.id}/messages`).expect(404);
    // 전체 채널은 나갈 수 없다
    await bob.post(`/messenger/rooms/${all.id}/leave`).expect(400);
  });

  it('keeps DMs private to the two participants — even from the company owner', async () => {
    dmId = (await alice.post('/messenger/dm', { userId: id.bob }).expect(201)).body.id;
    // 같은 상대와는 같은 방
    expect((await bob.post('/messenger/dm', { userId: id.alice }).expect(201)).body.id).toBe(dmId);
    await alice.post(`/messenger/rooms/${dmId}/messages`, { body: '비밀 이야기 secret-123' }).expect(201);
    const msgs = (await bob.get(`/messenger/rooms/${dmId}/messages`).expect(200)).body;
    expect(msgs.items[0].body).toBe('비밀 이야기 secret-123');

    for (const outsider of [carol, boss]) {
      await outsider.get(`/messenger/rooms/${dmId}`).expect(404);
      await outsider.get(`/messenger/rooms/${dmId}/messages`).expect(404);
      await outsider.post(`/messenger/rooms/${dmId}/messages`, { body: '끼어들기' }).expect(404);
      await outsider.post(`/messenger/rooms/${dmId}/join`).expect(404);
      await outsider.post(`/messenger/rooms/${dmId}/members`, { userIds: [id.carol] }).expect(404);
      await outsider.get(`/messenger/messages/${msgs.items[0].id}/thread`).expect(404);
      await outsider.post(`/messenger/messages/${msgs.items[0].id}/reactions`, { emoji: '👍' }).expect(404);
      await outsider.del(`/messenger/messages/${msgs.items[0].id}`).expect(404);
      expect((await outsider.get('/messenger/search?q=secret-123').expect(200)).body).toEqual([]);
      await outsider.get(`/messenger/search?q=secret&roomId=${dmId}`).expect(404);
    }
    // 감사 로그에도 DM 내용이 남지 않는다
    const logs = await prisma.auditLog.findMany({});
    expect(JSON.stringify(logs)).not.toContain('secret-123');
  });

  it('lets only DM participants download DM attachments', async () => {
    const up = await upload(bob, dmId, '첨부 내용 attach-xyz');
    expect(up.status).toBe(201);
    const fileId = up.body.id;
    const sent = await bob.post(`/messenger/rooms/${dmId}/messages`, { body: '파일 보내요', fileIds: [fileId] }).expect(201);
    expect(sent.body.attachments[0]).toMatchObject({ id: fileId, originalName: 'memo.txt' });

    expect((await alice.get(`/files/${fileId}/download`).expect(200)).text).toContain('attach-xyz');
    await carol.get(`/files/${fileId}/download`).expect(404);
    await boss.get(`/files/${fileId}/download`).expect(404);
    await carol.get(`/files/${fileId}`).expect(404);
    await carol.get(`/files?targetType=CHAT_ROOM&targetId=${dmId}`).expect(404);
    // 제3자는 남의 DM 에 파일을 올릴 수 없다
    expect((await upload(carol, dmId, 'x')).status).toBe(403);
    // 이미 보낸 파일·남이 올린 파일은 다시 첨부할 수 없다
    await bob.post(`/messenger/rooms/${dmId}/messages`, { body: '재사용', fileIds: [fileId] }).expect(400);
    await alice.post(`/messenger/rooms/${dmId}/messages`, { body: '남의 파일', fileIds: [fileId] }).expect(400);
  });

  it('soft-deletes messages: row kept, content and attachments removed', async () => {
    const m = (await bob.post(`/messenger/rooms/${dmId}/messages`, { body: '곧 지울 말' }).expect(201)).body;
    await alice.patch(`/messenger/messages/${m.id}`, { body: '남의 메시지 수정' }).expect(403);
    await alice.del(`/messenger/messages/${m.id}`).expect(403);
    await bob.patch(`/messenger/messages/${m.id}`, { body: '고친 말' }).expect(200);
    await bob.del(`/messenger/messages/${m.id}`).expect(200);
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.body).toBe('');
    expect(row.deletedAt).not.toBeNull();
    const item = (await alice.get(`/messenger/rooms/${dmId}/messages`).expect(200)).body.items.find((x: { id: string }) => x.id === m.id);
    expect(item).toMatchObject({ deleted: true, body: '' });

    // 첨부가 있던 메시지를 지우면 파일도 내려받을 수 없다
    const fileId = (await upload(bob, dmId, 'to be removed')).body.id;
    const withFile = (await bob.post(`/messenger/rooms/${dmId}/messages`, { body: '', fileIds: [fileId] }).expect(201)).body;
    await bob.del(`/messenger/messages/${withFile.id}`).expect(200);
    await alice.get(`/files/${fileId}/download`).expect(404);
  });

  it('restricts channel creation to managers and above', async () => {
    await bob.post('/messenger/rooms', { type: 'CHANNEL', name: '직원채널' }).expect(403);
    await guest.post('/messenger/rooms', { type: 'CHANNEL', name: '게스트채널' }).expect(403);
    channelId = (await alice.post('/messenger/rooms', { type: 'CHANNEL', name: '마케팅' }).expect(201)).body.id;
    await alice.post('/messenger/rooms', { type: 'CHANNEL', name: '마케팅' }).expect(409);
    privateId = (await alice.post('/messenger/rooms', { type: 'CHANNEL', name: '임원회의', isPrivate: true, memberIds: [id.bob] }).expect(201)).body.id;
  });

  it('public channels: viewable before joining, posting requires joining', async () => {
    await alice.post(`/messenger/rooms/${channelId}/messages`, { body: '채널 첫 메시지' }).expect(201);
    expect((await carol.get('/messenger/channels/browse').expect(200)).body.map((c: { id: string }) => c.id)).toContain(channelId);
    expect((await carol.get(`/messenger/rooms/${channelId}/messages`).expect(200)).body.items).toHaveLength(1);
    await carol.post(`/messenger/rooms/${channelId}/messages`, { body: '참여 전' }).expect(403);
    await carol.post(`/messenger/rooms/${channelId}/join`).expect(201);
    await carol.post(`/messenger/rooms/${channelId}/messages`, { body: '참여 후' }).expect(201);
    await carol.post(`/messenger/rooms/${channelId}/leave`).expect(201);
    await carol.post(`/messenger/rooms/${channelId}/messages`, { body: '나간 뒤' }).expect(403);
  });

  it('private channels: hidden from non-members, manageable by the owner', async () => {
    await alice.post(`/messenger/rooms/${privateId}/messages`, { body: '비공개 채널 내용' }).expect(201);
    expect((await carol.get('/messenger/channels/browse').expect(200)).body.map((c: { id: string }) => c.id)).not.toContain(privateId);
    await carol.get(`/messenger/rooms/${privateId}/messages`).expect(404);
    await carol.post(`/messenger/rooms/${privateId}/join`).expect(404);
    // 일반 참여자(밥)는 비공개 채널에 초대할 수 없다
    await bob.post(`/messenger/rooms/${privateId}/members`, { userIds: [id.carol] }).expect(403);
    // 최고관리자는 채널 관리 (DM 은 불가 — 위 테스트)
    await boss.get(`/messenger/rooms/${privateId}`).expect(200);
    await boss.patch(`/messenger/rooms/${privateId}`, { topic: '분기 회의' }).expect(200);
  });

  it('guests: only channels they are invited to, no DMs or groups', async () => {
    await guest.post('/messenger/dm', { userId: id.alice }).expect(403);
    await alice.post('/messenger/dm', { userId: id.guest }).expect(400);
    await alice.post('/messenger/rooms', { type: 'GROUP', memberIds: [id.bob, id.guest] }).expect(400);
    expect((await guest.get('/messenger/channels/browse').expect(200)).body).toEqual([]);
    await guest.get(`/messenger/rooms/${channelId}/messages`).expect(404);
    await alice.post(`/messenger/rooms/${channelId}/members`, { userIds: [id.guest] }).expect(201);
    expect((await guest.get(`/messenger/rooms/${channelId}/messages`).expect(200)).body.items.length).toBeGreaterThan(0);
    await guest.post(`/messenger/rooms/${channelId}/messages`, { body: '안녕하세요' }).expect(201);
    // 게스트는 파일을 올릴 수 없다
    expect((await upload(guest, channelId, 'x')).status).toBe(403);
  });

  it('groups: 3+ people, members only', async () => {
    await alice.post('/messenger/rooms', { type: 'GROUP', memberIds: [id.bob] }).expect(400);
    const groupId = (await alice.post('/messenger/rooms', { type: 'GROUP', memberIds: [id.bob, id.carol] }).expect(201)).body.id;
    await carol.post(`/messenger/rooms/${groupId}/messages`, { body: '그룹 안녕' }).expect(201);
    await boss.get(`/messenger/rooms/${groupId}/messages`).expect(404);
    await guest.get(`/messenger/rooms/${groupId}/messages`).expect(404);
  });

  it('mentions and thread replies go to the notification center', async () => {
    const m = (await alice.post(`/messenger/rooms/${channelId}/messages`, { body: '@밥 확인 부탁', mentionIds: [id.bob, id.carol] }).expect(201)).body;
    // 캐럴은 채널을 나갔으므로 멘션 대상에서 제외된다
    expect(m.mentions).toEqual([]);
    await bob.post(`/messenger/rooms/${channelId}/join`).expect(201);
    const m2 = (await alice.post(`/messenger/rooms/${channelId}/messages`, { body: '@밥 다시', mentionIds: [id.bob] }).expect(201)).body;
    expect(m2.mentions).toEqual([id.bob]);
    const n = await prisma.notification.findMany({ where: { userId: id.bob, type: 'MENTION' } });
    expect(n).toHaveLength(1);
    expect(n[0].link).toBe(`/admin/messenger?room=${channelId}&msg=${m2.id}`);

    await bob.post(`/messenger/rooms/${channelId}/messages`, { body: '네 확인했습니다', parentId: m2.id }).expect(201);
    const thread = (await alice.get(`/messenger/messages/${m2.id}/thread`).expect(200)).body;
    expect(thread.parent.replyCount).toBe(1);
    expect(thread.replies[0].body).toBe('네 확인했습니다');
    expect(await prisma.notification.count({ where: { userId: id.alice, type: 'COMMENT' } })).toBe(1);
    // 답글에 답글은 불가 (스레드는 한 단계)
    await alice.post(`/messenger/rooms/${channelId}/messages`, { body: 'x', parentId: thread.replies[0].id }).expect(400);
  });

  it('tracks unread counts and read state', async () => {
    await bob.post(`/messenger/rooms/${dmId}/read`).expect(201);
    expect((await bob.get('/messenger/unread').expect(200)).body.total).toBe(
      (await bob.get('/messenger/rooms').expect(200)).body.filter((r: { muted: boolean }) => !r.muted).reduce((s: number, r: { unread: number }) => s + r.unread, 0),
    );
    const before = (await bob.get('/messenger/rooms').expect(200)).body.find((r: { id: string }) => r.id === dmId).unread;
    expect(before).toBe(0);
    await alice.post(`/messenger/rooms/${dmId}/messages`, { body: '하나' }).expect(201);
    await alice.post(`/messenger/rooms/${dmId}/messages`, { body: '둘' }).expect(201);
    expect((await bob.get('/messenger/rooms').expect(200)).body.find((r: { id: string }) => r.id === dmId).unread).toBe(2);
    await bob.post(`/messenger/rooms/${dmId}/read`).expect(201);
    expect((await bob.get('/messenger/rooms').expect(200)).body.find((r: { id: string }) => r.id === dmId).unread).toBe(0);
    const room = (await alice.get(`/messenger/rooms/${dmId}`).expect(200)).body;
    expect(room.members.find((m: { id: string }) => m.id === id.bob).lastReadAt).toBeTruthy();
  });

  it('reactions toggle and pins', async () => {
    const m = (await alice.post(`/messenger/rooms/${dmId}/messages`, { body: '반응해 주세요' }).expect(201)).body;
    expect((await bob.post(`/messenger/messages/${m.id}/reactions`, { emoji: '👍' }).expect(201)).body.active).toBe(true);
    let item = (await alice.get(`/messenger/rooms/${dmId}/messages`).expect(200)).body.items.find((x: { id: string }) => x.id === m.id);
    expect(item.reactions).toEqual([{ emoji: '👍', count: 1, mine: false, users: ['밥'] }]);
    expect((await bob.post(`/messenger/messages/${m.id}/reactions`, { emoji: '👍' }).expect(201)).body.active).toBe(false);
    await bob.post(`/messenger/messages/${m.id}/reactions`, { emoji: '<script>' }).expect(400);
    await bob.post(`/messenger/messages/${m.id}/pin`).expect(201);
    expect((await alice.get(`/messenger/rooms/${dmId}/pins`).expect(200)).body.map((x: { id: string }) => x.id)).toEqual([m.id]);
    item = (await alice.get(`/messenger/rooms/${dmId}/messages`).expect(200)).body.items.find((x: { id: string }) => x.id === m.id);
    expect(item.pinned).toBe(true);
  });

  it('turns a message into a task and delivers the assignment to the notification inbox', async () => {
    const m = (await bob.post(`/messenger/rooms/${dmId}/messages`, { body: '견적서 금요일까지 보내기' }).expect(201)).body;
    await guest.post(`/messenger/messages/${m.id}/task`, {}).expect(403);
    await carol.post(`/messenger/messages/${m.id}/task`, {}).expect(404);
    const task = (await alice.post(`/messenger/messages/${m.id}/task`, { assigneeIds: [id.bob] }).expect(201)).body;
    expect(task.title).toBe('견적서 금요일까지 보내기');
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.description).toContain(`/admin/messenger?room=${dmId}`);

    // 밥의 알림함(BOT) 대화방에 업무 배정 알림이 들어온다
    const bobRooms = (await bob.get('/messenger/rooms').expect(200)).body;
    const inbox = bobRooms.find((r: { type: string }) => r.type === 'BOT');
    expect(inbox).toBeTruthy();
    expect(inbox.unread).toBeGreaterThan(0);
    const inboxMsgs = (await bob.get(`/messenger/rooms/${inbox.id}/messages`).expect(200)).body.items;
    expect(inboxMsgs.at(-1)).toMatchObject({ system: true, author: null });
    await bob.post(`/messenger/rooms/${inbox.id}/messages`, { body: '답장' }).expect(403);
    await alice.get(`/messenger/rooms/${inbox.id}/messages`).expect(404);
    await boss.get(`/messenger/rooms/${inbox.id}/messages`).expect(404);
  });

  it('presence: online / away, only for org members', async () => {
    await bob.post('/messenger/presence', { away: false }).expect(201);
    await carol.post('/messenger/presence', { away: true }).expect(201);
    const p = (await alice.get(`/messenger/presence?ids=${id.bob},${id.carol},${id.alice}`).expect(200)).body;
    expect(p).toEqual({ [id.bob]: 'online', [id.carol]: 'away', [id.alice]: 'offline' });
    await alice.get('/messenger/presence?ids=<x>').expect(400);
  });

  it('returns only messages from a given time on (for realtime refresh), with the same access checks', async () => {
    const room = (await alice.post('/messenger/dm', { userId: id.carol }).expect(201)).body.id;
    const first = (await alice.post(`/messenger/rooms/${room}/messages`, { body: '하나' }).expect(201)).body;
    await new Promise((r) => setTimeout(r, 5));
    const second = (await carol.post(`/messenger/rooms/${room}/messages`, { body: '둘' }).expect(201)).body;
    const third = (await alice.post(`/messenger/rooms/${room}/messages`, { body: '셋' }).expect(201)).body;
    // 스레드 답글은 대화 흐름에 넣지 않는다
    await carol.post(`/messenger/rooms/${room}/messages`, { body: '답글', parentId: first.id }).expect(201);

    const page = (await carol.get(`/messenger/rooms/${room}/messages?after=${encodeURIComponent(second.createdAt)}`).expect(200)).body;
    expect(page.items.map((m: { body: string }) => m.body)).toEqual(['둘', '셋']);
    expect(page.hasMore).toBe(false);
    expect(page.items[1].id).toBe(third.id);
    const capped = (await carol.get(`/messenger/rooms/${room}/messages?after=${encodeURIComponent(first.createdAt)}&limit=1`).expect(200)).body;
    expect(capped.items).toHaveLength(1);
    expect(capped.hasMore).toBe(true);

    await bob.get(`/messenger/rooms/${room}/messages?after=${encodeURIComponent(first.createdAt)}`).expect(404);
    await carol.get(`/messenger/rooms/${room}/messages?after=not-a-date`).expect(400);
  });

  it('does not expose realtime config when not configured', async () => {
    expect((await alice.get('/messenger/realtime').expect(200)).body).toEqual({ disabled: true });
  });
});
