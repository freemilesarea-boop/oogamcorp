import { INestApplication } from '@nestjs/common';
import webpush from 'web-push';
import { drainPending } from '../src/common/notify/push.service';
import { resetConfigCache } from '../src/config/configuration';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const FCM_A = 'https://fcm.googleapis.com/fcm/send/alice-device';
const FCM_B = 'https://fcm.googleapis.com/fcm/send/bob-device';
const FCM_C = 'https://fcm.googleapis.com/fcm/send/carol-device';
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe('Messenger new-message push', () => {
  let app: INestApplication;
  let alice: Client;
  let bob: Client;
  let carol: Client;
  const id: Record<string, string> = {};
  let spy: jest.SpyInstance;
  const sent = () => spy.mock.calls.map(([sub, payload]: [{ endpoint: string }, string]) => ({ endpoint: sub.endpoint, ...JSON.parse(payload) }));

  beforeAll(async () => {
    const vapid = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    resetConfigCache();
    const { organizationId } = await resetDatabase();
    app = await createApp();
    for (const [k, name] of [['alice', '앨리스'], ['bob', '밥'], ['carol', '캐롤']] as const) {
      const u = await createUser(organizationId, k === 'alice' ? 'MANAGER' : 'EMPLOYEE', { name });
      id[k] = u.id;
    }
    const all = await prisma.user.findMany({ where: { id: { in: Object.values(id) } } });
    const email = (k: string) => all.find((u) => u.id === id[k])!.email;
    alice = await login(app, email('alice'));
    bob = await login(app, email('bob'));
    carol = await login(app, email('carol'));
    await alice.post('/notifications/push/subscribe', { endpoint: FCM_A, keys }).expect(200);
    await bob.post('/notifications/push/subscribe', { endpoint: FCM_B, keys }).expect(200);
    await carol.post('/notifications/push/subscribe', { endpoint: FCM_C, keys }).expect(200);
    spy = jest.spyOn(webpush, 'sendNotification').mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  });
  afterAll(async () => {
    spy.mockRestore();
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(() => spy.mockClear());

  it('DM: pushes to the other person (not the sender) with sender name, preview, room tag and unread badge', async () => {
    const dm = (await alice.post('/messenger/dm', { userId: id.bob }).expect(201)).body.id;
    await alice.post(`/messenger/rooms/${dm}/messages`, { body: '내일 회의 10시 맞죠?' }).expect(201);
    await drainPending();
    await alice.post(`/messenger/rooms/${dm}/messages`, { body: '자료도 부탁해요' }).expect(201);
    await drainPending();
    const out = sent();
    expect(out.every((p) => p.endpoint === FCM_B)).toBe(true);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ title: '앨리스', body: '내일 회의 10시 맞죠?', tag: `chat-${dm}`, badge: 1 });
    expect(out[0].link).toContain(`/admin/messenger?room=${dm}`);
    expect(out[1]).toMatchObject({ badge: 2 });
  });

  it('channel: title has the channel name; muted members and people watching the screen are skipped', async () => {
    const ch = (await alice.post('/messenger/rooms', { type: 'CHANNEL', name: '영업팀', memberIds: [id.bob, id.carol] }).expect(201)).body.id;
    await carol.patch(`/messenger/rooms/${ch}/me`, { muted: true }).expect(200);
    await alice.post(`/messenger/rooms/${ch}/messages`, { body: '이번 주 실적 공유' }).expect(201);
    await drainPending();
    let out = sent();
    expect(out.map((p) => p.endpoint)).toEqual([FCM_B]);
    expect(out[0].title).toBe('앨리스 · #영업팀');

    // 밥이 화면을 보고 있으면 푸시 대신 화면 알림 (탭을 숨기면 다시 푸시)
    spy.mockClear();
    await bob.post('/messenger/presence', { away: false }).expect(201);
    await alice.post(`/messenger/rooms/${ch}/messages`, { body: '확인 부탁' }).expect(201);
    await drainPending();
    expect(sent()).toHaveLength(0);
    await bob.post('/messenger/presence', { away: true }).expect(201);
    await alice.post(`/messenger/rooms/${ch}/messages`, { body: '확인 부탁 2' }).expect(201);
    await drainPending();
    out = sent();
    expect(out.map((p) => p.endpoint)).toEqual([FCM_B]);
  });

  it('mentions get the existing mention notification only (no duplicate push); thread replies do not push everyone', async () => {
    const ch = (await alice.post('/messenger/rooms', { type: 'CHANNEL', name: '기획', memberIds: [id.bob, id.carol] }).expect(201)).body.id;
    await bob.post('/messenger/presence', { away: true }).expect(201);
    const m = (await alice.post(`/messenger/rooms/${ch}/messages`, { body: '@밥 확인해 주세요', mentionIds: [id.bob] }).expect(201)).body;
    await drainPending();
    const out = sent();
    expect(out.filter((p) => p.endpoint === FCM_B)).toHaveLength(1);
    expect(out.find((p) => p.endpoint === FCM_B)!.title).toContain('언급');
    expect(out.filter((p) => p.endpoint === FCM_C)).toHaveLength(1);

    spy.mockClear();
    await carol.post(`/messenger/rooms/${ch}/messages`, { body: '스레드 답글', parentId: m.id }).expect(201);
    await drainPending();
    // 원글 작성자(앨리스)만 답글 알림, 밥에게는 아무것도 가지 않는다
    expect(sent().map((p) => p.endpoint)).toEqual([FCM_A]);
  });
});
