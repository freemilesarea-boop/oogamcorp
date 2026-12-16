import { RealtimeService } from '../src/common/realtime/realtime.service';

/** 실시간 신호: 내용 없이 종류·방·"새 메시지" 표시만 보낸다 */
describe('RealtimeService.signal', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('sends kind, room and the optional new-message hint — nothing else', async () => {
    const svc = new RealtimeService();
    const settings = jest.spyOn(svc as unknown as { settings: () => unknown }, 'settings').mockReturnValue({ url: 'https://abc.supabase.co', serviceKey: 'service-test', publicKey: 'pub-test', secret: 'x'.repeat(32) });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 202 }));
    const roomId = '0b3c2f8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
    await svc.signal(['u1', 'u2', 'u1'], { kind: 'message', roomId, op: 'new' });
    await svc.signal(['u1'], { kind: 'read', roomId });
    expect(settings).toHaveBeenCalled();
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as { messages: { payload: object }[] });
    expect(bodies[0].messages).toHaveLength(2);
    expect(bodies[0].messages[0].payload).toEqual({ kind: 'message', roomId, op: 'new' });
    expect(bodies[1].messages[0].payload).toEqual({ kind: 'read', roomId });
  });
});
