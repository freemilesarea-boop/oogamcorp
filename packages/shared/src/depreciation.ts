import { fromMinor, toMinor } from './money';

/**
 * 비품·자산 정액법 감가상각 (단순 계산).
 *   장부가액 = 구입가 × max(0, 1 − 경과 개월 / 내용연수(개월))
 * - 경과 개월은 구입일부터 기준일까지 '꽉 찬' 달 수 (예: 1/31 → 2/27 은 0개월, 2/28 은 1개월로 보지 않고 말일 보정: 1/31 → 2/28(말일) 은 1개월).
 * - 금액은 Decimal 문자열("1234.50")로 다루고, 소수 둘째 자리 미만은 버린다(부동소수점 오차 없음).
 * - 기준일이 구입일보다 이르면 경과 0개월(장부가 = 구입가), 내용연수가 0 이하이면 장부가 0.
 */
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(s: string): [number, number, number] {
  const m = YMD.exec(s);
  if (!m) throw new Error(`유효하지 않은 날짜: ${s}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** from → to 사이 꽉 찬 개월 수 (to < from 이면 0). 시작일이 말일이면 대상 달의 말일도 한 달로 본다 */
export function monthsElapsed(from: string, to: string): number {
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  let months = (ty - fy) * 12 + (tm - fm);
  const dueDay = Math.min(fd, lastDay(ty, tm));
  if (td < dueDay) months -= 1;
  return Math.max(0, months);
}

export interface BookValueInput {
  /** 구입가 (Decimal 문자열 또는 숫자) */
  cost: string | number;
  /** 구입일 YYYY-MM-DD */
  purchaseDate: string;
  /** 내용연수 (개월) */
  usefulLifeMonths: number;
  /** 기준일 YYYY-MM-DD */
  asOf: string;
}

/** 정액법 장부가액 (Decimal 문자열, 소수 둘째 자리까지 — 그 아래는 버림) */
export function straightLineBookValue({ cost, purchaseDate, usefulLifeMonths, asOf }: BookValueInput): string {
  const minor = toMinor(cost);
  if (minor <= 0n) return fromMinor(minor < 0n ? 0n : minor);
  const life = Math.floor(usefulLifeMonths);
  if (!Number.isFinite(life) || life <= 0) return '0.00';
  const elapsed = monthsElapsed(purchaseDate, asOf);
  const remaining = Math.max(0, life - elapsed);
  return fromMinor((minor * BigInt(remaining)) / BigInt(life));
}

export interface DepreciationItem {
  categoryId: string;
  categoryName: string;
  cost: string | number | null;
  purchaseDate: string | null;
  usefulLifeMonths: number;
  /** 폐기·분실 자산은 장부가 0 으로 본다 */
  writtenOff?: boolean;
}

export interface DepreciationGroup { categoryId: string; categoryName: string; count: number; totalCost: string; bookValue: string }
export interface DepreciationSummary { count: number; totalCost: string; bookValue: string; byCategory: DepreciationGroup[] }

/**
 * 감가상각 요약 (총 구입가·장부가, 분류별). 구입가가 없는 자산은 건너뛴다.
 * 구입일이 없으면 상각하지 않은 것으로 보고 장부가 = 구입가.
 */
export function depreciationSummary(items: DepreciationItem[], asOf: string): DepreciationSummary {
  const groups = new Map<string, { categoryName: string; count: number; cost: bigint; book: bigint }>();
  let count = 0;
  let cost = 0n;
  let book = 0n;
  for (const it of items) {
    if (it.cost == null || it.cost === '') continue;
    const c = toMinor(it.cost);
    const b = it.writtenOff
      ? 0n
      : it.purchaseDate
        ? toMinor(straightLineBookValue({ cost: it.cost, purchaseDate: it.purchaseDate, usefulLifeMonths: it.usefulLifeMonths, asOf }))
        : c;
    count += 1;
    cost += c;
    book += b;
    const g = groups.get(it.categoryId) ?? { categoryName: it.categoryName, count: 0, cost: 0n, book: 0n };
    g.count += 1;
    g.cost += c;
    g.book += b;
    groups.set(it.categoryId, g);
  }
  return {
    count,
    totalCost: fromMinor(cost),
    bookValue: fromMinor(book),
    byCategory: [...groups.entries()]
      .map(([categoryId, g]) => ({ categoryId, categoryName: g.categoryName, count: g.count, totalCost: fromMinor(g.cost), bookValue: fromMinor(g.book) }))
      .sort((a, b) => a.categoryName.localeCompare(b.categoryName, 'ko')),
  };
}
