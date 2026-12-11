import { expand, isOccurrence, isValidRule, ruleForExport, truncateRule } from './recurrence';

const d = (s: string) => new Date(s);

describe('recurrence', () => {
  it('expands weekly rules in Korean time (Monday 08:00 KST is Sunday 23:00 UTC)', () => {
    // 2026-12-07 (월) 08:00 KST
    const ev = { recurrence: 'FREQ=WEEKLY;BYDAY=MO', startAt: d('2026-12-06T23:00:00Z'), endAt: d('2026-12-07T00:00:00Z'), allDay: false };
    const occ = expand(ev, d('2026-12-01T00:00:00Z'), d('2026-12-31T00:00:00Z'));
    expect(occ.map((o) => o.start.toISOString())).toEqual([
      '2026-12-06T23:00:00.000Z', '2026-12-13T23:00:00.000Z', '2026-12-20T23:00:00.000Z', '2026-12-27T23:00:00.000Z',
    ]);
    expect(occ[1].end.toISOString()).toBe('2026-12-14T00:00:00.000Z');
  });

  it('skips excluded dates and honours COUNT / UNTIL', () => {
    const base = { startAt: d('2026-12-01T01:00:00Z'), endAt: d('2026-12-01T02:00:00Z'), allDay: false };
    const ex = expand({ ...base, recurrence: 'FREQ=DAILY;COUNT=5', exdates: [d('2026-12-03T01:00:00Z')] }, d('2026-11-01'), d('2027-01-01'));
    expect(ex).toHaveLength(4);
    expect(ex.map((o) => o.start.getUTCDate())).toEqual([1, 2, 4, 5]);
    const cut = truncateRule('FREQ=DAILY;COUNT=5', d('2026-12-03T01:00:00Z'), false);
    expect(cut).toBe('FREQ=DAILY;UNTIL=20261203T095959');
    expect(expand({ ...base, recurrence: cut }, d('2026-11-01'), d('2027-01-01')).map((o) => o.start.getUTCDate())).toEqual([1, 2]);
  });

  it('handles all-day series by date', () => {
    const ev = { recurrence: 'FREQ=MONTHLY', startAt: d('2026-01-31T00:00:00Z'), endAt: d('2026-01-31T23:59:59.999Z'), allDay: true };
    const occ = expand(ev, d('2026-01-01'), d('2026-06-01'));
    // 31일이 없는 달은 건너뛴다 (RFC 5545)
    expect(occ.map((o) => o.start.toISOString().slice(0, 10))).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
    expect(truncateRule('FREQ=MONTHLY', d('2026-05-31T00:00:00Z'), true)).toBe('FREQ=MONTHLY;UNTIL=20260530');
  });

  it('returns a single occurrence for non-recurring events and validates rules', () => {
    const ev = { recurrence: null, startAt: d('2026-12-01T01:00:00Z'), endAt: d('2026-12-01T02:00:00Z'), allDay: false };
    expect(expand(ev, d('2026-12-01'), d('2026-12-02'))).toHaveLength(1);
    expect(expand(ev, d('2026-12-02'), d('2026-12-03'))).toHaveLength(0);
    expect(isValidRule('FREQ=WEEKLY;BYDAY=MO,WE')).toBe(true);
    expect(isValidRule('BOGUS')).toBe(false);
    expect(isOccurrence({ ...ev, recurrence: 'FREQ=DAILY' }, d('2026-12-05T01:00:00Z'))).toBe(true);
    expect(isOccurrence({ ...ev, recurrence: 'FREQ=DAILY' }, d('2026-12-05T01:30:00Z'))).toBe(false);
  });

  it('converts floating UNTIL to UTC for export', () => {
    expect(ruleForExport('FREQ=DAILY;UNTIL=20261203T095959', false)).toBe('FREQ=DAILY;UNTIL=20261203T005959Z');
    expect(ruleForExport('FREQ=DAILY;UNTIL=20261203', true)).toBe('FREQ=DAILY;UNTIL=20261203');
  });
});
