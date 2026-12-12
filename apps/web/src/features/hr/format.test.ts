import { describe, expect, it } from 'vitest';
import { codeFor, formatMinutes, formatWon, localIncomeTax, mergeItems, totalsOf, type PayItem } from './format';

describe('hr format', () => {
  it('formats won with optional decimals', () => {
    expect(formatWon('3065000')).toBe('3,065,000원');
    expect(formatWon('0.3')).toBe('0.3원');
    expect(formatWon('12.50')).toBe('12.5원');
    expect(formatWon(null)).toBe('-');
  });
  it('formats minutes', () => {
    expect(formatMinutes(510)).toBe('8시간 30분');
    expect(formatMinutes(480)).toBe('8시간');
    expect(formatMinutes(null)).toBe('-');
  });
  it('totals exactly (0.1 + 0.2)', () => {
    const items: PayItem[] = [
      { kind: 'EARNING', code: 'A', label: 'a', amount: '0.1' },
      { kind: 'EARNING', code: 'B', label: 'b', amount: '0.2' },
      { kind: 'DEDUCTION', code: 'C', label: 'c', amount: '0.05' },
      { kind: 'DEDUCTION', code: 'D', label: 'd', amount: 'oops' },
    ];
    expect(totalsOf(items)).toEqual({ gross: '0.30', deduction: '0.05', net: '0.25' });
  });
  it('computes 지방소득세 as 10% floored to 10 won', () => {
    expect(localIncomeTax('74350')).toBe('7430');
    expect(localIncomeTax('99')).toBe('0');
    expect(localIncomeTax('bad')).toBe('0');
  });
  it('merges suggested deductions by code', () => {
    const items: PayItem[] = [{ kind: 'EARNING', code: 'BASE', label: '기본급', amount: '100' }, { kind: 'DEDUCTION', code: 'NATIONAL_PENSION', label: '국민연금', amount: '1' }];
    const merged = mergeItems(items, [{ kind: 'DEDUCTION', code: 'NATIONAL_PENSION', label: '국민연금', amount: '4' }, { kind: 'DEDUCTION', code: 'INCOME_TAX', label: '소득세', amount: '0' }]);
    expect(merged.map((i) => `${i.code}:${i.amount}`)).toEqual(['BASE:100', 'NATIONAL_PENSION:4', 'INCOME_TAX:0']);
    expect(items[1].amount).toBe('1');
  });
  it('maps known labels to codes', () => {
    expect(codeFor('기본급', 0, 'EARNING')).toBe('BASE');
    expect(codeFor('특별수당', 2, 'EARNING')).toBe('E3');
  });
});
