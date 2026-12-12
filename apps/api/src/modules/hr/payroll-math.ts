import { Prisma } from '@prisma/client';

/**
 * 급여명세서 계산 규칙 (근로기준법 제48조 임금명세서).
 * 4대보험 근로자 부담 요율 — 2026년 기준. 요율이 바뀌면 이 파일의 상수만 고친다.
 * 아래 값으로 만든 공제액은 어디까지나 "제안값"이며 화면에서 고칠 수 있다.
 * (국민연금 기준소득월액 상·하한, 비과세 소득 공제, 소득세 간이세액표는 반영하지 않는다)
 */
export const INSURANCE_RATES_2026 = {
  /** 국민연금 근로자 부담 4.5% */
  NATIONAL_PENSION: '0.045',
  /** 건강보험 근로자 부담 3.545% */
  HEALTH_INSURANCE: '0.03545',
  /** 장기요양보험 = 건강보험료 × 12.95% */
  LONG_TERM_CARE_OF_HEALTH: '0.1295',
  /** 고용보험(실업급여) 근로자 부담 0.9% */
  EMPLOYMENT_INSURANCE: '0.009',
  /** 지방소득세 = 소득세 × 10% */
  LOCAL_INCOME_TAX_OF_INCOME_TAX: '0.1',
} as const;

export const MAX_PAYSLIP_ITEMS = 30;
/** 0 이상, 소수 둘째 자리까지 (음수·NaN·지수 표기 거부) */
export const AMOUNT_PATTERN = /^\d{1,13}(\.\d{1,2})?$/;

export type PayItemKind = 'EARNING' | 'DEDUCTION';
export interface PayItem {
  kind: PayItemKind;
  code: string;
  label: string;
  amount: string;
}

/** 표준 공제 항목 코드 */
export const DEDUCTION_CODES = {
  NATIONAL_PENSION: { label: '국민연금' },
  HEALTH_INSURANCE: { label: '건강보험' },
  LONG_TERM_CARE: { label: '장기요양보험' },
  EMPLOYMENT_INSURANCE: { label: '고용보험' },
  INCOME_TAX: { label: '소득세' },
  LOCAL_INCOME_TAX: { label: '지방소득세' },
} as const;

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/** 원 단위 10원 미만 절사 (4대보험·지방소득세 관행) */
export function floorTo10(v: Prisma.Decimal): Prisma.Decimal {
  return v.div(10).floor().mul(10);
}

export function isValidAmount(s: unknown): s is string {
  return typeof s === 'string' && AMOUNT_PATTERN.test(s);
}

/** 항목 합계를 Decimal 로 다시 계산한다 (부동소수점 오차 없음) */
export function computeTotals(items: PayItem[]): { grossPay: Prisma.Decimal; totalDeduction: Prisma.Decimal; netPay: Prisma.Decimal } {
  let gross = D(0);
  let deduction = D(0);
  for (const it of items) {
    if (!isValidAmount(it.amount)) throw new Error(`invalid amount: ${String(it.amount)}`);
    if (it.kind === 'EARNING') gross = gross.add(it.amount);
    else deduction = deduction.add(it.amount);
  }
  return { grossPay: gross, totalDeduction: deduction, netPay: gross.sub(deduction) };
}

/** 금액을 저장용 문자열로 (소수 둘째 자리 고정이 아닌, 불필요한 0 제거) */
export function money(v: Prisma.Decimal): string {
  return v.toDecimalPlaces(2).toString();
}

export interface DeductionSuggestion {
  base: string;
  items: PayItem[];
  total: string;
}

/**
 * 과세 대상 지급액(gross)에서 4대보험 근로자 부담분 제안값을 계산한다.
 * 소득세는 간이세액표를 쓰지 않으므로 입력값(incomeTax, 없으면 0)을 그대로 두고, 지방소득세만 10% 로 계산한다.
 */
export function suggestDeductions(gross: string, incomeTax?: string): DeductionSuggestion {
  if (!isValidAmount(gross)) throw new Error('invalid gross');
  if (incomeTax !== undefined && !isValidAmount(incomeTax)) throw new Error('invalid incomeTax');
  const base = D(gross);
  const R = INSURANCE_RATES_2026;
  const pension = floorTo10(base.mul(R.NATIONAL_PENSION));
  const health = floorTo10(base.mul(R.HEALTH_INSURANCE));
  const care = floorTo10(health.mul(R.LONG_TERM_CARE_OF_HEALTH));
  const employment = floorTo10(base.mul(R.EMPLOYMENT_INSURANCE));
  const tax = D(incomeTax ?? 0).toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN);
  const localTax = floorTo10(tax.mul(R.LOCAL_INCOME_TAX_OF_INCOME_TAX));
  const entries: [keyof typeof DEDUCTION_CODES, Prisma.Decimal][] = [
    ['NATIONAL_PENSION', pension],
    ['HEALTH_INSURANCE', health],
    ['LONG_TERM_CARE', care],
    ['EMPLOYMENT_INSURANCE', employment],
    ['INCOME_TAX', tax],
    ['LOCAL_INCOME_TAX', localTax],
  ];
  const items = entries.map(([code, v]) => ({ kind: 'DEDUCTION' as const, code, label: DEDUCTION_CODES[code].label, amount: money(v) }));
  const total = entries.reduce((a, [, v]) => a.add(v), D(0));
  return { base: money(base), items, total: money(total) };
}
