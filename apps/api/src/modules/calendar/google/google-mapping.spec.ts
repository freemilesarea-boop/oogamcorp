import { exdatesFromGoogle, fromGoogle, ruleFromGoogle, toGoogle } from './google-mapping';

const base = { id: 'e1', title: '주간 회의', isPrivate: false };

describe('google mapping', () => {
  it('timed event round-trips with KST UNTIL and EXDATE', () => {
    const ev = {
      ...base, startAt: new Date('2026-12-07T01:00:00Z'), endAt: new Date('2026-12-07T02:00:00Z'), allDay: false,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T235959', exdates: [new Date('2026-12-14T01:00:00Z')],
    };
    const g = toGoogle(ev, 'https://oogam.co.kr/admin/calendar?event=e1') as Record<string, any>;
    expect(g.start).toEqual({ dateTime: '2026-12-07T01:00:00.000Z', timeZone: 'Asia/Seoul' });
    expect(g.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T145959Z', 'EXDATE;TZID=Asia/Seoul:20261214T100000']);
    expect(g.extendedProperties.private.oogamEventId).toBe('e1');
    expect(g.source.url).toContain('event=e1');
    const back = fromGoogle({ id: 'g1', summary: '주간 회의', start: g.start, end: g.end, recurrence: g.recurrence })!;
    expect(back.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T235959');
    expect(back.exdates.map((d) => d.toISOString())).toEqual(['2026-12-14T01:00:00.000Z']);
    expect(back.startAt.toISOString()).toBe('2026-12-07T01:00:00.000Z');
  });

  it('all-day uses exclusive end date on Google', () => {
    const ev = { ...base, startAt: new Date('2026-12-24T00:00:00Z'), endAt: new Date('2026-12-25T23:59:59.999Z'), allDay: true };
    const g = toGoogle(ev) as Record<string, any>;
    expect(g.start).toEqual({ date: '2026-12-24' });
    expect(g.end).toEqual({ date: '2026-12-26' });
    expect(g.source).toBeUndefined();
    const back = fromGoogle({ id: 'g', start: g.start, end: g.end })!;
    expect(back.allDay).toBe(true);
    expect(back.endAt.toISOString()).toBe('2026-12-25T23:59:59.999Z');
    expect(back.title).toBe('(제목 없음)');
  });

  it('parses EXDATE variants', () => {
    expect(exdatesFromGoogle('EXDATE:20261214T010000Z').map((d) => d.toISOString())).toEqual(['2026-12-14T01:00:00.000Z']);
    expect(exdatesFromGoogle('EXDATE;VALUE=DATE:20261224,20261225').length).toBe(2);
    expect(exdatesFromGoogle('EXDATE;TZID=Asia/Seoul:20261214T100000')[0].toISOString()).toBe('2026-12-14T01:00:00.000Z');
    expect(exdatesFromGoogle('garbage')).toEqual([]);
  });

  it('rejects unsafe or invalid rules', () => {
    expect(ruleFromGoogle('RRULE:FREQ=DAILY;COUNT=3', false)).toBe('FREQ=DAILY;COUNT=3');
    expect(ruleFromGoogle('RRULE:FOO=BAR', false)).toBeNull();
    expect(ruleFromGoogle('RRULE:FREQ=DAILY;X-<script>=1', false)).toBeNull();
  });

  it('ignores events without usable times', () => {
    expect(fromGoogle({ id: 'x', start: { dateTime: 'nope' }, end: { dateTime: '2026-01-01T00:00:00Z' } })).toBeNull();
    expect(fromGoogle({ id: 'x', start: { date: '2026-01-01' }, end: { dateTime: '2026-01-01T00:00:00Z' } })).toBeNull();
  });
});
