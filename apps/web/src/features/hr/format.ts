import { addAmounts, fromMinor, subtractAmounts, toMinor } from '@oogam/shared';

export type PayItemKind = 'EARNING' | 'DEDUCTION';
export interface PayItem { kind: PayItemKind; code: string; label: string; amount: string }

/** 0 이상, 소수 둘째 자리까지 (서버와 같은 규칙) */
export const AMOUNT_RE = /^\d{1,13}(\.\d{1,2})?$/;

/** "1234567.5" → "1,234,567.5원" */
export function formatWon(amount: string | number | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '-';
  let s: string;
  try {
    s = fromMinor(toMinor(typeof amount === 'number' ? amount : String(amount)));
  } catch {
    return String(amount);
  }
  const neg = s.startsWith('-');
  const [int, frac] = (neg ? s.slice(1) : s).split('.');
  const intFmt = BigInt(int).toLocaleString('ko-KR');
  const f = frac.replace(/0+$/, '');
  return `${neg ? '-' : ''}${intFmt}${f ? `.${f}` : ''}원`;
}

/** 분 → "8시간 30분" */
export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined) return '-';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

/** 화면에서 즉시 보여 주는 합계 (서버가 저장 시 다시 계산한다). 잘못된 금액은 0 으로 본다 */
export function totalsOf(items: PayItem[]): { gross: string; deduction: string; net: string } {
  const ok = (a: string) => (AMOUNT_RE.test(a) ? a : '0');
  const gross = addAmounts('0', ...items.filter((i) => i.kind === 'EARNING').map((i) => ok(i.amount)));
  const deduction = addAmounts('0', ...items.filter((i) => i.kind === 'DEDUCTION').map((i) => ok(i.amount)));
  return { gross, deduction, net: subtractAmounts(gross, deduction) };
}

/** 지방소득세 = 소득세 × 10% (10원 미만 절사) */
export function localIncomeTax(incomeTax: string): string {
  if (!AMOUNT_RE.test(incomeTax)) return '0';
  const won = toMinor(incomeTax) / 100n;
  return String((won / 100n) * 10n);
}

/** 제안 공제 항목을 기존 항목에 합친다: 같은 코드는 금액만 바꾸고, 없으면 끝에 추가 */
export function mergeItems(items: PayItem[], suggested: PayItem[]): PayItem[] {
  const out = items.map((i) => ({ ...i }));
  for (const s of suggested) {
    const hit = out.find((i) => i.kind === s.kind && i.code === s.code);
    if (hit) hit.amount = s.amount;
    else out.push({ ...s });
  }
  return out;
}

/** 라벨에서 항목 코드 만들기 (영문·숫자·밑줄만 허용) */
export function codeFor(label: string, index: number, kind: PayItemKind): string {
  const known: Record<string, string> = {
    기본급: 'BASE', 식대: 'MEAL', 연장근로수당: 'OVERTIME', 야간근로수당: 'NIGHT', 휴일근로수당: 'HOLIDAY', 상여금: 'BONUS', 직책수당: 'POSITION', 차량유지비: 'CAR',
    국민연금: 'NATIONAL_PENSION', 건강보험: 'HEALTH_INSURANCE', 장기요양보험: 'LONG_TERM_CARE', 고용보험: 'EMPLOYMENT_INSURANCE', 소득세: 'INCOME_TAX', 지방소득세: 'LOCAL_INCOME_TAX',
  };
  return known[label.trim()] ?? `${kind === 'EARNING' ? 'E' : 'D'}${index + 1}`;
}
