import { INestApplication } from '@nestjs/common';
import webpush from 'web-push';
import { NotifyService } from '../src/common/notify/notify.service';
import { drainPending, isAllowedPushEndpoint } from '../src/common/notify/push.service';
import { resetConfigCache } from '../src/config/configuration';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
const APPLE = 'https://web.push.apple.com/QGx-device-token';
// 테스트 전용 형식의 키 (실제 발송은 모킹)
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe('Web push', () => {
  let app: INestApplication;
  let orgId: string;
  let a: Client;
  let b: Client;
  let aId: string;
  let bId: string;
  let spy: jest.SpyInstance;

  beforeAll(async () => {
    const vapid = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    resetConfigCache();
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const ua = await createUser(orgId, 'EMPLOYEE', { name: '가' });
    const ub = await createUser(orgId, 'EMPLOYEE', { name: '나' });
    aId = ua.id;
    bId = ub.id;
    a = await login(app, ua.email);
    b = await login(app, ub.email);
    spy = jest.spyOn(webpush, 'sendNotification');
  });
  afterAll(async () => {
    spy.mockRestore();
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  it('only allows known push services', () => {
    expect(isAllowedPushEndpoint(FCM)).toBe(true);
    expect(isAllowedPushEndpoint(APPLE)).toBe(true);
    expect(isAllowedPushEndpoint('https://evil.example.com/push')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
  });

  it('exposes the public key and status', async () => {
    const k = await a.get('/notifications/push/key');
    expect(k.status).toBe(200);
    expect(k.body.enabled).toBe(true);
    expect(k.body.publicKey).toBe(process.env.VAPID_PUBLIC_KEY);
    const s = await a.get('/notifications/push/status');
    expect(s.body.devices).toBe(0);
  });

  it('rejects unknown endpoints and invalid bodies', async () => {
    expect((await a.post('/notifications/push/subscribe', { endpoint: 'https://evil.example.com/x', keys })).status).toBe(400);
    expect((await a.post('/notifications/push/subscribe', { endpoint: FCM })).status).toBe(400);
  });

  it('subscribes, and moves a device to the account that logged in last', async () => {
    expect((await a.post('/notifications/push/subscribe', { endpoint: FCM, keys })).status).toBe(200);
    expect((await a.post('/notifications/push/subscribe', { endpoint: APPLE, keys })).status).toBe(200);
    expect((await a.get('/notifications/push/status')).body.devices).toBe(2);
    expect((await b.post('/notifications/push/subscribe', { endpoint: APPLE, keys })).status).toBe(200);
    expect((await a.get('/notifications/push/status')).body.devices).toBe(1);
    expect((await b.get('/notifications/push/status')).body.devices).toBe(1);
  });

  it('pushes notifications to recipients and drops expired subscriptions', async () => {
    spy.mockReset();
    spy.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint === APPLE) throw Object.assign(new Error('gone'), { statusCode: 410 });
      return { statusCode: 201, body: '', headers: {} };
    });
    await app.get(NotifyService).send({
      organizationId: orgId, userIds: [aId, bId], actorId: bId, type: 'MENTION', title: '나님이 회의록에서 회원님을 언급했습니다', link: '/admin/docs/x',
    });
    await drainPending();
    // 행위자 본인(b)에게는 보내지 않는다
    expect(spy).toHaveBeenCalledTimes(1);
    const [sub, payload] = spy.mock.calls[0];
    expect(sub.endpoint).toBe(FCM);
    expect(JSON.parse(payload)).toMatchObject({ title: '나님이 회의록에서 회원님을 언급했습니다', link: '/admin/docs/x' });

    spy.mockClear();
    await app.get(NotifyService).send({ organizationId: orgId, userIds: [bId], type: 'MENTION', title: 't', link: 'https://evil.example.com' });
    await drainPending();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(spy.mock.calls[0][1]).link).toBe('/admin/notifications');
    expect((await b.get('/notifications/push/status')).body.devices).toBe(0);
  });

  it('unsubscribes only own devices', async () => {
    await b.post('/notifications/push/unsubscribe', { endpoint: FCM });
    expect((await a.get('/notifications/push/status')).body.devices).toBe(1);
    await a.post('/notifications/push/unsubscribe', { endpoint: FCM });
    expect((await a.get('/notifications/push/status')).body.devices).toBe(0);
  });
});
