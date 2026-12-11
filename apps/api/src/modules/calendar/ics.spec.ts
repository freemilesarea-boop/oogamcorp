import { buildIcs, expandIcs, safeRrule } from './ics';
import { normalizeIcalUrl } from './calendar-sync.service';

const GOOGLE_SAMPLE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Seoul',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0900',
  'TZOFFSETTO:+0900',
  'TZNAME:KST',
  'DTSTART:19700101T000000',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Asia/Seoul:20261214T100000',
  'DTEND;TZID=Asia/Seoul:20261214T110000',
  'RRULE:FREQ=WEEKLY;COUNT=3',
  'EXDATE;TZID=Asia/Seoul:20261221T100000',
  'UID:weekly@google.com',
  'SUMMARY:주간 회의',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261227',
  'UID:holiday@google.com',
  'SUMMARY:연말 휴가',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20261215T010000Z',
  'DTEND:20261215T020000Z',
  'UID:cancelled@google.com',
  'STATUS:CANCELLED',
  'SUMMARY:취소됨',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('ics', () => {
  it('expands recurring Google events with timezone and EXDATE, skips cancelled', () => {
    const out = expandIcs(GOOGLE_SAMPLE, new Date('2026-12-01T00:00:00Z'), new Date('2027-01-31T00:00:00Z'));
    const weekly = out.filter((e) => e.uid === 'weekly@google.com');
    expect(weekly.map((e) => e.startAt)).toEqual(['2026-12-14T01:00:00.000Z', '2026-12-28T01:00:00.000Z']);
    const holiday = out.find((e) => e.uid === 'holiday@google.com')!;
    expect(holiday).toMatchObject({ allDay: true, startAt: '2026-12-25T00:00:00.000Z', endAt: '2026-12-26T23:59:59.999Z', title: '연말 휴가' });
    expect(out.some((e) => e.uid === 'cancelled@google.com')).toBe(false);
  });

  it('limits to the requested range', () => {
    const out = expandIcs(GOOGLE_SAMPLE, new Date('2026-12-20T00:00:00Z'), new Date('2026-12-24T00:00:00Z'));
    expect(out).toHaveLength(0);
  });

  it('rejects non-calendar text', () => {
    expect(() => expandIcs('BEGIN:VCARD\r\nEND:VCARD', new Date(), new Date())).toThrow();
  });

  it('builds a feed that round-trips through the parser', () => {
    const ics = buildIcs('오감 일정 (테스트)', [
      { id: 'a', title: '회의, 준비; 체크', description: '줄1\n줄2', location: '본사', startAt: new Date('2026-12-14T01:00:00Z'), endAt: new Date('2026-12-14T02:00:00Z'), allDay: false, updatedAt: new Date() },
      { id: 'b', title: '워크숍', startAt: new Date('2026-12-18T00:00:00Z'), endAt: new Date('2026-12-19T23:59:59.999Z'), allDay: true, updatedAt: new Date(), recurrence: 'RRULE:FREQ=YEARLY' },
    ]);
    expect(ics).toContain(String.raw`SUMMARY:회의\, 준비\; 체크`);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261218');
    expect(ics).toContain('DTEND;VALUE=DATE:20261220');
    expect(ics).toContain('RRULE:FREQ=YEARLY');
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    const back = expandIcs(ics, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'));
    expect(back.find((e) => e.uid === 'a@oogam.co.kr')).toMatchObject({ title: '회의, 준비; 체크', description: '줄1\n줄2' });
    expect(back.find((e) => e.uid === 'b@oogam.co.kr')).toMatchObject({ allDay: true, endAt: '2026-12-19T23:59:59.999Z' });
  });

  it('only exports well-formed RRULEs', () => {
    expect(safeRrule('FREQ=WEEKLY;BYDAY=MO,WE')).toBe('FREQ=WEEKLY;BYDAY=MO,WE');
    expect(safeRrule('FREQ=DAILY\r\nATTACH:http://x')).toBeNull();
    expect(safeRrule('BYDAY=MO')).toBeNull();
  });

  it('accepts only Google-style private iCal addresses (SSRF guard)', () => {
    expect(normalizeIcalUrl('webcal://calendar.google.com/calendar/ical/abc%40gmail.com/private-123/basic.ics').protocol).toBe('https:');
    for (const bad of [
      'http://calendar.google.com/calendar/ical/x/basic.ics',
      'https://169.254.169.254/latest/meta-data',
      'https://calendar.google.com.evil.com/calendar/ical/x/basic.ics',
      'https://calendar.google.com/calendar/embed?src=x',
      'https://user:pw@calendar.google.com/calendar/ical/x/basic.ics',
      'https://calendar.google.com:8443/calendar/ical/x/basic.ics',
      'file:///etc/passwd',
    ]) expect(() => normalizeIcalUrl(bad)).toThrow();
  });
});
