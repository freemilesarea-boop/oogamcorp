import { drainPending } from './push.service';
import { NotifyService } from './notify.service';

/** 서버리스(DB 연결 1개)에서 트랜잭션 안의 알림이 바깥 연결을 기다리며 트랜잭션을 멈추게 하지 않는지 */
describe('NotifyService: 트랜잭션 안에서 보내기', () => {
  const input = { organizationId: 'org', userIds: ['approver'], type: 'APPROVAL_REQUESTED' as const, title: '[결재 요청] 테스트', actorId: 'me' };

  function setup() {
    let committed = false;
    const findMany = jest.fn(async () => {
      // 연결 1개짜리 풀: 트랜잭션이 끝나기 전에는 바깥 연결을 받을 수 없다
      if (!committed) throw new Error('트랜잭션이 연결을 쥐고 있어 기다리다 시간 초과');
      return [];
    });
    const prisma = { notificationPreference: { findMany } };
    const tx = {
      notification: { create: jest.fn(async () => ({ id: 'n1' })) },
      chatRoom: { upsert: jest.fn(async () => ({ id: 'room' })) },
      chatMember: { upsert: jest.fn(async () => ({})) },
      chatMessage: { create: jest.fn(async () => ({})) },
    };
    const queue = { enqueueEmail: jest.fn(async () => undefined) };
    const realtime = { signal: jest.fn(async () => undefined) };
    const push = { enabled: true, dispatch: jest.fn() };
    const svc = new NotifyService(prisma as never, queue as never, realtime as never, push as never);
    return { svc, tx, findMany, realtime, push, commit: () => (committed = true) };
  }

  it('트랜잭션 안에서는 바깥 연결 조회·실시간 신호·푸시를 커밋 뒤로 미룬다', async () => {
    const { svc, tx, findMany, realtime, push, commit } = setup();
    await svc.send(input, tx as never);
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    expect(tx.chatMessage.create).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    expect(realtime.signal).not.toHaveBeenCalled();
    commit();
    await drainPending();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(push.dispatch).toHaveBeenCalledWith(['approver'], expect.objectContaining({ title: '[결재 요청] 테스트' }));
    expect(realtime.signal).toHaveBeenCalledWith(['approver'], { kind: 'notification' });
  });

  it('트랜잭션 밖에서는 바로 보낸다', async () => {
    const { svc, findMany, realtime, push, commit } = setup();
    commit();
    const prismaAsTx = (svc as unknown as { prisma: object }).prisma;
    Object.assign(prismaAsTx, setup().tx);
    await svc.send(input, prismaAsTx as never);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(push.dispatch).toHaveBeenCalledTimes(1);
    expect(realtime.signal).toHaveBeenCalledTimes(1);
  });
});
