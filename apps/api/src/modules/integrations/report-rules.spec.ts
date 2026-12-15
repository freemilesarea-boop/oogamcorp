import { decodeGroupKey, dedupeSubject, encodeGroupKey, kstYmd, markdownToChatText, normalizeTitle, postsToMessenger, reportRoomKey, reportRoomName, sameSubject, titleSubject } from './report-rules';

describe('report rules', () => {
  it('normalizes repeated alert titles so differing numbers collapse', () => {
    const a = normalizeTitle('NOC 경보: 3곳 응답 없음 (2026-12-12 09:05)');
    const b = normalizeTitle('NOC 경보: 12곳 응답 없음 (2026-12-13 21:40:11)');
    expect(a).toBe(b);
    expect(normalizeTitle('주문 3f2a9c1e-1111-4222-8333-123456789abc 실패')).toBe(normalizeTitle('주문 0b0e2c3d-aaaa-4bbb-8ccc-0123456789ab 실패'));
    expect(normalizeTitle('매장 점검 리포트')).not.toBe(normalizeTitle('매장 방어 문자 점검'));
  });

  it('round-trips group keys and rejects garbage', () => {
    const g = { source: '듣다', kind: null, pattern: 'noc 경보: #곳' };
    expect(decodeGroupKey(encodeGroupKey(g))).toEqual(g);
    expect(decodeGroupKey('not-json')).toBeNull();
    expect(decodeGroupKey(Buffer.from('[1,2,3]').toString('base64url'))).toBeNull();
  });

  it('matches recovery and outage by title subject or dedupeKey', () => {
    const rule = { down: 'brand_player_down', up: 'brand_player_recovered' };
    expect(titleSubject('브랜드 플레이어 중단 - 강남점')).toBe('강남점');
    expect(titleSubject('제목만 있음')).toBeNull();
    expect(sameSubject({ title: '플레이어 복구 - 강남점', dedupeKey: null }, { title: '플레이어 중단 – 강남점', dedupeKey: null }, rule)).toBe(true);
    expect(sameSubject({ title: '플레이어 복구 - 강남점', dedupeKey: null }, { title: '플레이어 중단 - 홍대점', dedupeKey: null }, rule)).toBe(false);
    expect(dedupeSubject('brand_player_down:store-42', [rule.down, rule.up])).toBe('store 42');
    expect(sameSubject({ title: '복구', dedupeKey: 'brand_player_recovered:store-42' }, { title: '중단', dedupeKey: 'brand_player_down:store-42' }, rule)).toBe(true);
  });

  it('formats KST dates', () => {
    expect(kstYmd(new Date('2026-12-12T15:30:00Z'))).toBe('2026-12-13');
    expect(kstYmd(new Date('2026-12-12T14:59:00Z'))).toBe('2026-12-12');
  });
});

describe('postsToMessenger', () => {
  it('정기점검 요약만 메신저 알림함으로 보낸다', () => {
    expect(postsToMessenger('store_check_report')).toBe(true);
    expect(postsToMessenger('noc_alert')).toBe(false);
    expect(postsToMessenger('store_check_ours')).toBe(false);
    expect(postsToMessenger(null)).toBe(false);
    expect(postsToMessenger(undefined)).toBe(false);
  });
});

describe('report chat room', () => {
  it('names one room per source', () => {
    expect(reportRoomName('듣다')).toBe('듣다 리포트');
    expect(reportRoomKey('org', '듣다')).toBe('report:org:듣다');
  });
  it('keeps line breaks and strips markdown markers', () => {
    const t = markdownToChatText('## 요약\n- **숙대점**: 매장 쪽\n- [상세](https://x.test/a)\n\n\n\n> 참고 `code`');
    expect(t).toBe('요약\n• 숙대점: 매장 쪽\n• 상세 (https://x.test/a)\n\n참고 code');
  });
  it('truncates long bodies', () => {
    expect(markdownToChatText('a'.repeat(50), 10)).toBe(`${'a'.repeat(9)}…`);
  });
});
