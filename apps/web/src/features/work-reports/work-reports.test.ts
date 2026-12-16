import { describe, expect, it } from 'vitest';
import { draftPayload } from './detail-view';
import { parseNum } from './ui';

const base = { title: '', summary: '', issues: '', nextPlan: '', links: [], items: [] };
const item = { key: 'a', title: '광고', body: '', metricName: '', unit: '', value: '', prevValue: '', changePct: '', direction: 'HIGHER' as const };

describe('work report draft', () => {
  it('parses numbers with commas and %', () => {
    expect(parseNum('1,234.5')).toBe(1234.5);
    expect(parseNum('-5%')).toBe(-5);
    expect(parseNum('')).toBeNull();
    expect(Number.isNaN(parseNum('abc'))).toBe(true);
  });
  it('omits blank prevValue so the server fills it from the last report', () => {
    const r = draftPayload({ ...base, items: [{ ...item, value: '120' }] });
    expect(r.payload).toMatchObject({ items: [{ title: '광고', value: 120, changePct: null }] });
    expect((r.payload as { items: object[] }).items[0]).not.toHaveProperty('prevValue');
    const r2 = draftPayload({ ...base, items: [{ ...item, value: '120', prevValue: '100' }] });
    expect((r2.payload as { items: { prevValue: number }[] }).items[0].prevValue).toBe(100);
  });
  it('reports input errors', () => {
    expect(draftPayload({ ...base, items: [{ ...item, title: ' ' }] }).error).toContain('업무명');
    expect(draftPayload({ ...base, items: [{ ...item, value: '1a' }] }).error).toContain('숫자');
    expect(draftPayload({ ...base, links: [{ label: 'x', url: 'javascript:alert(1)' }] }).error).toContain('https://');
    const ok = draftPayload({ ...base, links: [{ label: '', url: 'https://a.com' }, { label: '', url: '' }] });
    expect(ok.payload).toMatchObject({ links: [{ label: 'https://a.com', url: 'https://a.com' }] });
  });
});
