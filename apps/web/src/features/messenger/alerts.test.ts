import { describe, expect, it } from 'vitest';
import { alertText, parsePrefs, roomsWithNewMessages, titleWithCount, unreadTotal } from './alerts';
import type { RoomListItem } from './api';

const room = (o: Partial<RoomListItem>): RoomListItem => ({
  id: 'r', type: 'CHANNEL', name: '일반', topic: null, isPrivate: false, isDefault: false, archived: false, muted: false, role: 'MEMBER',
  memberCount: 3, members: [], self: false, unread: 0, mentionCount: 0, lastMessageAt: '2026-12-16T00:00:00Z',
  lastMessage: { body: '안녕하세요', authorName: '앨리스', createdAt: '2026-12-16T00:00:00Z' }, ...o,
});

describe('messenger alerts', () => {
  it('finds rooms whose unread count grew, skipping muted, archived and the room on screen; newest first', () => {
    const prev = new Map([['a', 0], ['b', 2], ['c', 0], ['d', 0], ['e', 0]]);
    const rooms = [
      room({ id: 'a', unread: 1, lastMessage: { body: '1', authorName: 'x', createdAt: '2026-12-16T01:00:00Z' } }),
      room({ id: 'b', unread: 2 }),
      room({ id: 'c', unread: 3, muted: true }),
      room({ id: 'd', unread: 1, archived: true }),
      room({ id: 'e', unread: 4 }),
      room({ id: 'f', unread: 1, lastMessage: { body: '새 방', authorName: 'y', createdAt: '2026-12-16T02:00:00Z' } }),
    ];
    expect(roomsWithNewMessages(prev, rooms, 'e').map((r) => r.id)).toEqual(['f', 'a']);
    expect(roomsWithNewMessages(prev, rooms, null).map((r) => r.id)).toEqual(['f', 'a', 'e']);
  });

  it('formats titles and alert text', () => {
    expect(titleWithCount('메신저 · 오감', 3)).toBe('(3) 메신저 · 오감');
    expect(titleWithCount('(3) 메신저 · 오감', 5)).toBe('(5) 메신저 · 오감');
    expect(titleWithCount('(99+) 메신저', 0)).toBe('메신저');
    expect(titleWithCount('메신저', 120)).toBe('(99+) 메신저');
    expect(alertText(room({ type: 'CHANNEL', name: '영업' }))).toEqual({ title: '앨리스 · #영업', body: '안녕하세요' });
    expect(alertText(room({ type: 'DM', name: '앨리스', lastMessage: { body: '', authorName: '앨리스', createdAt: '' } }))).toEqual({ title: '앨리스', body: '파일을 보냈습니다' });
  });

  it('sums unread excluding muted rooms', () => {
    expect(unreadTotal([room({ unread: 2 }), room({ unread: 5, muted: true }), room({ unread: 1 })])).toBe(3);
  });

  it('parses saved settings with safe defaults', () => {
    expect(parsePrefs(null)).toEqual({ sound: true, popup: true });
    expect(parsePrefs('{"sound":false}')).toEqual({ sound: false, popup: true });
    expect(parsePrefs('not json')).toEqual({ sound: true, popup: true });
  });
});
