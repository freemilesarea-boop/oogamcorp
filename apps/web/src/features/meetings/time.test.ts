import { describe, expect, it } from 'vitest';
import { fromKstInput, meetingWhen, toKstInput } from './time';

describe('meeting time (KST)', () => {
  it('round-trips datetime-local in Korean time', () => {
    expect(toKstInput('2026-12-16T05:00:00.000Z')).toBe('2026-12-16T14:00');
    expect(fromKstInput('2026-12-16T14:00')).toBe('2026-12-16T05:00:00.000Z');
    expect(fromKstInput('2026-12-17T00:30')).toBe('2026-12-16T15:30:00.000Z');
    expect(fromKstInput('')).toBeNull();
    expect(toKstInput(null)).toBe('');
  });
  it('formats a meeting time range', () => {
    const s = meetingWhen('2026-12-16T05:00:00.000Z', '2026-12-16T06:00:00.000Z');
    expect(s).toContain('12월 16일');
    expect(s).toContain('~');
  });
});
