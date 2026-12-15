import { describe, expect, it } from 'vitest';
import { applyButtonVars } from './extensions/button-block';
import { dateCandidates, formatDateMention, parseDatePart, parseTime } from './extensions/date-parse';

// 2026-12-15 (화) 10:00 KST
const NOW = new Date('2026-12-15T01:00:00Z');

describe('15단계 날짜 멘션 해석', () => {
  it('상대 날짜와 여러 표기', () => {
    expect(parseDatePart('오늘', NOW)).toBe('2026-12-15');
    expect(parseDatePart('내일', NOW)).toBe('2026-12-16');
    expect(parseDatePart('모레', NOW)).toBe('2026-12-17');
    expect(parseDatePart('다음주', NOW)).toBe('2026-12-22');
    expect(parseDatePart('12/25', NOW)).toBe('2026-12-25');
    expect(parseDatePart('12월25일', NOW)).toBe('2026-12-25');
    expect(parseDatePart('2027-02-03', NOW)).toBe('2027-02-03');
    // 이미 지난 날짜는 내년
    expect(parseDatePart('1/5', NOW)).toBe('2027-01-05');
    expect(parseDatePart('20일', NOW)).toBe('2026-12-20');
    expect(parseDatePart('3일', NOW)).toBe('2027-01-03');
    expect(parseDatePart('2/30', NOW)).toBeNull();
    expect(parseDatePart('홍길동', NOW)).toBeNull();
  });

  it('시각', () => {
    expect(parseTime('15:00')).toBe('15:00');
    expect(parseTime('15시')).toBe('15:00');
    expect(parseTime('오후3시')).toBe('15:00');
    expect(parseTime('9시반')).toBe('09:30');
    expect(parseTime('오전12시')).toBe('00:00');
    expect(parseTime('25:00')).toBeNull();
    expect(parseTime('15')).toBeNull();
  });

  it('@ 메뉴 후보', () => {
    expect(dateCandidates('내일15시', NOW)[0]).toMatchObject({ date: '2026-12-16', time: '15:00', reminder: false });
    expect(dateCandidates('12/25', NOW)[0]).toMatchObject({ date: '2026-12-25', time: null });
    expect(dateCandidates('리마인더', NOW)[0]).toMatchObject({ date: '2026-12-16', time: '09:00', reminder: true });
    expect(dateCandidates('리마인더12/24', NOW)[0]).toMatchObject({ date: '2026-12-24', time: '09:00', reminder: true });
    expect(dateCandidates('내', NOW).map((c) => c.date)).toEqual(['2026-12-16']);
    expect(dateCandidates('김민서', NOW)).toEqual([]);
    expect(dateCandidates('', NOW)).toHaveLength(2);
  });

  it('표시', () => {
    expect(formatDateMention('2026-12-15', null, NOW)).toBe('오늘');
    expect(formatDateMention('2026-12-16', '09:00', NOW)).toBe('내일 09:00');
    expect(formatDateMention('2026-12-25', null, NOW)).toBe('12월 25일 (금)');
    expect(formatDateMention('2027-01-05', null, NOW)).toBe('2027년 1월 5일 (화)');
  });

  it('버튼 변수', () => {
    expect(applyButtonVars('- [ ] {{오늘}} {{나}}', '앨리스', NOW)).toBe('- [ ] 12월 15일 (화) 앨리스');
    expect(applyButtonVars('{{날짜}} / {{지금}}', null, NOW)).toBe('2026-12-15 / 2026-12-15 10:00');
  });
});
