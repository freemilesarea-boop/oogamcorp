import { describe, expect, it } from 'vitest';
import { meetingPayload } from './detail-view';

const base = {
  title: '주간 회의', start: '2026-12-16T14:00', end: '15:00', location: '', visibility: 'ATTENDEES' as const,
  attendeeIds: ['u1'], externalAttendees: '', agenda: '', notes: '', decisions: '', links: [], items: [],
};

describe('meetingPayload', () => {
  it('converts KST inputs to ISO and drops blank new action items', () => {
    const r = meetingPayload({
      ...base,
      items: [
        { key: 'a', id: 'i1', text: '광고안', assigneeId: 'u1', dueDate: '2026-12-31', done: false, task: null },
        { key: 'b', text: '  ', assigneeId: '', dueDate: '', done: false, task: null },
      ],
    }, '2026-12-16T00:00:00.000Z');
    expect(r.payload).toMatchObject({
      meetingAt: '2026-12-16T05:00:00.000Z',
      endAt: '2026-12-16T06:00:00.000Z',
      location: null,
      actionItems: [{ id: 'i1', text: '광고안', assigneeId: 'u1', dueDate: '2026-12-31', done: false }],
    });
  });
  it('validates title, times, items and links', () => {
    expect(meetingPayload({ ...base, title: ' ' }, 'x').error).toContain('제목');
    expect(meetingPayload({ ...base, start: '' }, 'x').error).toContain('일시');
    expect(meetingPayload({ ...base, end: '13:00' }, 'x').error).toContain('종료');
    expect(meetingPayload({ ...base, items: [{ key: 'a', id: 'i1', text: '', assigneeId: '', dueDate: '', done: false, task: null }] }, 'x').error).toContain('할 일');
    expect(meetingPayload({ ...base, links: [{ label: 'x', url: 'ftp://a' }] }, 'x').error).toContain('https://');
  });
});
