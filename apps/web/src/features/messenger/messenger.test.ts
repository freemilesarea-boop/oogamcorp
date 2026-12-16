import { describe, expect, it } from 'vitest';
import { buildCsp } from '@/middleware';
import { collectMentions, mentionQuery, safeHref, tokenize } from './format';
import { joinFrame, parseSignal, socketUrl } from './realtime';

describe('메신저 본문 표시', () => {
  const bob = { id: '11111111-1111-1111-1111-111111111111', name: '밥' };

  it('splits mentions and links, keeping other text as plain text', () => {
    const segs = tokenize('@밥 이거 https://example.com/a?b=1 확인 /admin/docs/abc 와 <script>', [bob]);
    expect(segs).toEqual([
      { type: 'mention', text: '@밥', userId: bob.id },
      { type: 'text', text: ' 이거 ' },
      { type: 'link', text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1', internal: false },
      { type: 'text', text: ' 확인 ' },
      { type: 'link', text: '/admin/docs/abc', href: '/admin/docs/abc', internal: true },
      { type: 'text', text: ' 와 <script>' },
    ]);
  });

  it('only highlights names the server confirmed, and @채널 only when mentionAll', () => {
    expect(tokenize('@캐럴 안녕', [bob]).every((s) => s.type === 'text')).toBe(true);
    expect(tokenize('@채널 공지', [], false)[0].type).toBe('text');
    expect(tokenize('@채널 공지', [], true)[0]).toMatchObject({ type: 'mention', all: true });
  });

  it('never produces javascript: links', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(tokenize('javascript:alert(1)', []).some((s) => s.type === 'link')).toBe(false);
  });

  it('collects only mentions still present in the text', () => {
    expect(collectMentions('@밥 확인', [bob, { id: 'x', name: '캐럴' }])).toEqual({ mentionIds: [bob.id], mentionAll: false });
    expect(collectMentions('@전체 공지', [])).toEqual({ mentionIds: [], mentionAll: true });
  });

  it('detects the @query being typed', () => {
    expect(mentionQuery('안녕 @밥', 5)).toEqual({ start: 3, query: '밥' });
    expect(mentionQuery('메일 a@b', 6)).toBeNull();
  });
});

describe('실시간 신호', () => {
  const cfg = { url: 'https://abc.supabase.co', key: 'sb_publishable_x', topic: 'oogam-u-T0PIC' };

  it('builds the socket URL and join frame for a public broadcast topic', () => {
    expect(socketUrl(cfg)).toBe('wss://abc.supabase.co/realtime/v1/websocket?apikey=sb_publishable_x&vsn=1.0.0');
    const j = joinFrame(cfg, '1');
    expect(j.topic).toBe('realtime:oogam-u-T0PIC');
    expect(j.event).toBe('phx_join');
  });

  it('accepts only well-formed signals on its own topic', () => {
    const roomId = '22222222-2222-2222-2222-222222222222';
    const frame = { topic: 'realtime:oogam-u-T0PIC', event: 'broadcast', payload: { type: 'broadcast', event: 'signal', payload: { kind: 'message', roomId } } };
    expect(parseSignal(frame, cfg)).toEqual({ kind: 'message', roomId });
    expect(parseSignal({ ...frame, topic: 'realtime:other' }, cfg)).toBeNull();
    expect(parseSignal({ ...frame, payload: { payload: { kind: 'evil' } } }, cfg)).toBeNull();
    expect(parseSignal({ ...frame, payload: { payload: { kind: 'room', roomId: '../x' } } }, cfg)).toEqual({ kind: 'room', roomId: undefined });
  });

  it('allows the realtime websocket host in CSP only when configured', () => {
    expect(buildCsp('n', { dev: false, realtimeUrl: 'https://abc.supabase.co' })).toContain("connect-src 'self' wss://abc.supabase.co");
    expect(buildCsp('n', { dev: false })).toContain("connect-src 'self';");
  });
});

describe('messenger optimistic send cache', () => {
  const msg = (id: string, body = id) => ({ id, body }) as unknown as import('./api').ChatMessage;
  const data = { pageParams: [undefined], pages: [{ items: [msg('a'), msg('b')], hasMore: true }, { items: [msg('z')], hasMore: false }] };

  it('appends a temp message to the latest page and swaps it for the server copy', async () => {
    const { upsertLatest } = await import('./api');
    const withTemp = upsertLatest(data, msg('tmp-1'))!;
    expect(withTemp.pages[0].items.map((m) => m.id)).toEqual(['a', 'b', 'tmp-1']);
    const swapped = upsertLatest(withTemp, msg('real-1'), 'tmp-1')!;
    expect(swapped.pages[0].items.map((m) => m.id)).toEqual(['a', 'b', 'real-1']);
    expect(swapped.pages[1].items.map((m) => m.id)).toEqual(['z']);
    expect(upsertLatest(undefined, msg('x'))).toBeUndefined();
  });

  it('removes a failed temp message', async () => {
    const { removeFromPages, upsertLatest } = await import('./api');
    const withTemp = upsertLatest(data, msg('tmp-2'))!;
    expect(removeFromPages(withTemp, 'tmp-2')!.pages[0].items.map((m) => m.id)).toEqual(['a', 'b']);
  });
});

describe('메신저 사진 보기 목록', async () => {
  const { collectImages } = await import('./image-viewer');
  const base = { roomId: 'r', parentId: null, body: '', mentions: [], mentionAll: false, editedAt: null, mine: false, reactions: [], replyCount: 0, pinned: false, system: false, link: null } as unknown as import('./api').ChatMessage;
  const att = (id: string, mime: string, downloadable = true) => ({ id, originalName: `${id}.x`, mimeType: mime, detectedMime: null, size: 1, downloadable, url: `/api/v1/files/${id}/download` });
  it('보낸 순서대로 사진만 모은다 (삭제·보내는 중·문서·SVG·검사 대기 제외)', () => {
    const list = collectImages([
      { ...base, id: 'm1', createdAt: '2026-12-16T01:00:00Z', author: { id: 'u', name: '김대표', avatarUrl: null }, attachments: [att('a', 'image/png'), att('doc', 'application/pdf'), att('b', 'image/jpeg')] },
      { ...base, id: 'm2', createdAt: '2026-12-16T02:00:00Z', author: null, deleted: true, attachments: [att('c', 'image/png')] },
      { ...base, id: 'm3', createdAt: '2026-12-16T03:00:00Z', author: null, pending: true, attachments: [att('d', 'image/png')] },
      { ...base, id: 'm4', createdAt: '2026-12-16T04:00:00Z', author: null, attachments: [att('svg', 'image/svg+xml'), att('wait', 'image/png', false), att('e', 'image/webp')] },
    ] as never);
    expect(list.map((x) => x.id)).toEqual(['a', 'b', 'e']);
    expect(list[0].caption).toMatch(/^김대표 · /);
    expect(list[2].caption).toMatch(/^알 수 없음 · /);
  });
});
