import { computeTotals, floorTo10, isValidAmount, suggestDeductions, type PayItem } from './payroll-math';
import { Prisma } from '@prisma/client';

describe('payroll math', () => {
  it('sums items exactly with decimals (0.1 + 0.2 = 0.3)', () => {
    const items: PayItem[] = [
      { kind: 'EARNING', code: 'BASE', label: '기본급', amount: '0.1' },
      { kind: 'EARNING', code: 'MEAL', label: '식대', amount: '0.2' },
      { kind: 'DEDUCTION', code: 'X', label: '공제', amount: '0.05' },
    ];
    const t = computeTotals(items);
    expect(t.grossPay.toString()).toBe('0.3');
    expect(t.totalDeduction.toString()).toBe('0.05');
    expect(t.netPay.toString()).toBe('0.25');
  });

  it('rejects negative, NaN and exponent amounts', () => {
    for (const bad of ['-1', 'NaN', '1e5', '1.234', '', ' 1', 'Infinity']) expect(isValidAmount(bad)).toBe(false);
    for (const ok of ['0', '1', '1000000.5', '99.99']) expect(isValidAmount(ok)).toBe(true);
    expect(() => computeTotals([{ kind: 'EARNING', code: 'A', label: 'a', amount: '-5' }])).toThrow();
  });

  it('floors to 10 won', () => {
    expect(floorTo10(new Prisma.Decimal('13772.325')).toString()).toBe('13770');
    expect(floorTo10(new Prisma.Decimal('9.99')).toString()).toBe('0');
  });

  it('suggests 2026 4대보험 employee shares and 지방소득세 = 소득세 × 10%', () => {
    const s = suggestDeductions('3000000', '74350');
    const by = Object.fromEntries(s.items.map((i) => [i.code, i.amount]));
    expect(by.NATIONAL_PENSION).toBe('135000'); // 4.5%
    expect(by.HEALTH_INSURANCE).toBe('106350'); // 3.545%
    expect(by.LONG_TERM_CARE).toBe('13770'); // 106,350 × 12.95% = 13,772.3 → 10원 미만 절사
    expect(by.EMPLOYMENT_INSURANCE).toBe('27000'); // 0.9%
    expect(by.INCOME_TAX).toBe('74350');
    expect(by.LOCAL_INCOME_TAX).toBe('7430');
    expect(s.total).toBe('363900');
    expect(s.items.every((i) => i.kind === 'DEDUCTION')).toBe(true);
  });

  it('leaves income tax at 0 when not given', () => {
    const s = suggestDeductions('2500000');
    const by = Object.fromEntries(s.items.map((i) => [i.code, i.amount]));
    expect(by.INCOME_TAX).toBe('0');
    expect(by.LOCAL_INCOME_TAX).toBe('0');
    expect(by.NATIONAL_PENSION).toBe('112500');
    expect(by.HEALTH_INSURANCE).toBe('88620'); // 88,625 → 88,620
  });

  it('rejects invalid input', () => {
    expect(() => suggestDeductions('-1')).toThrow();
    expect(() => suggestDeductions('100', 'abc')).toThrow();
  });
});
