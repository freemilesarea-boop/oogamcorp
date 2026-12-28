import { MediaService } from './media.service';

/** HTML 업로드 완료 확인: 스토리지가 압축 응답(content-length 없음)을 줘도 크기를 확인한다 */
describe('MediaService.completeHtml (supabase)', () => {
  const env = { ...process.env };
  const auth = { organizationId: 'caca8786-1626-4951-b49f-ee3bcbbe885c', userId: 'u1' } as never;
  const key = 'cms-html/caca8786-1626-4951-b49f-ee3bcbbe885c/2026/12/4fe73721-eecb-4adc-939a-3158b24b09e3.txt';
  const audit = { forUser: jest.fn(async () => undefined) };
  const svc = new MediaService({} as never, audit as never);
  const realFetch = global.fetch;

  beforeAll(() => {
    process.env.MEDIA_STORAGE = 'supabase';
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  });
  afterAll(() => {
    process.env = env;
    global.fetch = realFetch;
  });

  it('압축 없이 요청해 content-length 로 확인', async () => {
    const fetchMock = jest.fn(async (_u: string, init?: RequestInit) => {
      const identity = (init?.headers as Record<string, string> | undefined)?.['Accept-Encoding'] === 'identity';
      return new Response(null, { status: 200, headers: identity ? { 'content-length': '201083' } : { 'content-encoding': 'br' } });
    });
    global.fetch = fetchMock as never;
    await expect(svc.completeHtml(auth, key)).resolves.toMatchObject({ size: 201083 });
  });

  it('content-length 가 끝내 없으면 파일 정보 API 크기로 확인', async () => {
    const fetchMock = jest.fn(async (u: string) =>
      u.includes('/object/info/public/')
        ? new Response(JSON.stringify({ size: 201083 }), { status: 200 })
        : new Response(null, { status: 200, headers: { 'content-encoding': 'gzip' } }),
    );
    global.fetch = fetchMock as never;
    await expect(svc.completeHtml(auth, key)).resolves.toMatchObject({ size: 201083 });
    expect(fetchMock.mock.calls[1][0]).toBe(`https://proj.supabase.co/storage/v1/object/info/public/oogam-site-html/${key}`);
  });

  it('정말 없으면 다시 첨부 안내', async () => {
    global.fetch = jest.fn(async () => new Response(null, { status: 400 })) as never;
    await expect(svc.completeHtml(auth, key)).rejects.toThrow('업로드된 파일을 찾을 수 없습니다');
  });
});
