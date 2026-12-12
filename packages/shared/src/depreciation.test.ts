import { describe, expect, it } from 'vitest';
import { depreciationSummary, monthsElapsed, straightLineBookValue } from './depreciation';

describe('monthsElapsed', () => {
  it('counts full months only', () => {
    expect(monthsElapsed('2026-01-15', '2026-01-31')).toBe(0);
    expect(monthsElapsed('2026-01-15', '2026-02-14')).toBe(0);
    expect(monthsElapsed('2026-01-15', '2026-02-15')).toBe(1);
    expect(monthsElapsed('2024-03-01', '2026-03-01')).toBe(24);
  });
  it('treats month-end purchase dates with end-of-month correction', () => {
    expect(monthsElapsed('2026-01-31', '2026-02-27')).toBe(0);
    expect(monthsElapsed('2026-01-31', '2026-02-28')).toBe(1);
    expect(monthsElapsed('2026-01-31', '2026-03-30')).toBe(1);
    expect(monthsElapsed('2026-01-31', '2026-03-31')).toBe(2);
  });
  it('never goes negative', () => {
    expect(monthsElapsed('2026-05-01', '2026-01-01')).toBe(0);
  });
  it('rejects malformed dates', () => {
    expect(() => monthsElapsed('2026/01/01', '2026-01-01')).toThrow();
  });
});

describe('straightLineBookValue', () => {
  it('is cost at purchase and zero after the useful life', () => {
    expect(straightLineBookValue({ cost: '1200000', purchaseDate: '2026-01-01', usefulLifeMonths: 12, asOf: '2026-01-01' })).toBe('1200000.00');
    expect(straightLineBookValue({ cost: '1200000', purchaseDate: '2026-01-01', usefulLifeMonths: 12, asOf: '2026-07-01' })).toBe('600000.00');
    expect(straightLineBookValue({ cost: '1200000', purchaseDate: '2026-01-01', usefulLifeMonths: 12, asOf: '2027-01-01' })).toBe('0.00');
    expect(straightLineBookValue({ cost: '1200000', purchaseDate: '2026-01-01', usefulLifeMonths: 12, asOf: '2030-01-01' })).toBe('0.00');
  });
  it('truncates below 0.01 without floating point error', () => {
    // 1,000,000 × 59/60 = 983,333.333…
    expect(straightLineBookValue({ cost: '1000000', purchaseDate: '2026-01-01', usefulLifeMonths: 60, asOf: '2026-02-01' })).toBe('983333.33');
    expect(straightLineBookValue({ cost: '0.10', purchaseDate: '2026-01-01', usefulLifeMonths: 3, asOf: '2026-02-01' })).toBe('0.06');
  });
  it('handles future purchase dates, zero cost and invalid life', () => {
    expect(straightLineBookValue({ cost: '500', purchaseDate: '2027-01-01', usefulLifeMonths: 12, asOf: '2026-01-01' })).toBe('500.00');
    expect(straightLineBookValue({ cost: '0', purchaseDate: '2026-01-01', usefulLifeMonths: 12, asOf: '2026-06-01' })).toBe('0.00');
    expect(straightLineBookValue({ cost: '500', purchaseDate: '2026-01-01', usefulLifeMonths: 0, asOf: '2026-06-01' })).toBe('0.00');
  });
});

describe('depreciationSummary', () => {
  it('totals by category, skipping items without cost and zeroing written-off items', () => {
    const s = depreciationSummary(
      [
        { categoryId: 'nb', categoryName: '노트북', cost: '1200000', purchaseDate: '2026-01-01', usefulLifeMonths: 12 },
        { categoryId: 'nb', categoryName: '노트북', cost: '600000', purchaseDate: null, usefulLifeMonths: 12 },
        { categoryId: 'mn', categoryName: '모니터', cost: '300000', purchaseDate: '2026-01-01', usefulLifeMonths: 60, writtenOff: true },
        { categoryId: 'mn', categoryName: '모니터', cost: null, purchaseDate: '2026-01-01', usefulLifeMonths: 60 },
      ],
      '2026-07-01',
    );
    expect(s.count).toBe(3);
    expect(s.totalCost).toBe('2100000.00');
    expect(s.bookValue).toBe('1200000.00');
    expect(s.byCategory).toEqual([
      { categoryId: 'nb', categoryName: '노트북', count: 2, totalCost: '1800000.00', bookValue: '1200000.00' },
      { categoryId: 'mn', categoryName: '모니터', count: 1, totalCost: '300000.00', bookValue: '0.00' },
    ]);
  });
});
