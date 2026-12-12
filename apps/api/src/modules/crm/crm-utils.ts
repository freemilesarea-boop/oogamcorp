import { BadRequestException } from '@nestjs/common';
import type { BillingCycle } from '@prisma/client';

const DAY = 86_400_000;
const KST = 9 * 3_600_000;

/** 한국 날짜 기준 오늘 (UTC 자정 Date — @db.Date 컬럼과 비교용) */
export function kstToday(now = new Date()): Date {
  const k = new Date(now.getTime() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
}

export const ymd = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);

/** 'YYYY-MM-DD' → UTC 자정 Date (존재하지 않는 날짜는 거절) */
export function parseDate(s: string, label = '날짜'): Date {
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || ymd(d) !== s) throw new BadRequestException(`${label}가 올바르지 않습니다.`);
  return d;
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY);
}

export function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / DAY);
}

/** 월 단위 더하기 (말일 보정: 1/31 + 1개월 → 2/28) */
export function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const target = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), last)));
}

/** 자동 갱신 1회 기간 (월·분기·연 단위, 그 외는 1년) */
export function renewEnd(end: Date, cycle: BillingCycle | null): Date {
  switch (cycle) {
    case 'MONTHLY':
      return addMonths(end, 1);
    case 'QUARTERLY':
      return addMonths(end, 3);
    default:
      return addMonths(end, 12);
  }
}

/** 사업자등록번호: 숫자만 남겨 10자리인지 확인 */
export function normalizeBusinessNumber(v: string | null | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const digits = v.replace(/[\s-]/g, '');
  if (!digits) return null;
  if (!/^\d{10}$/.test(digits)) throw new BadRequestException('사업자등록번호는 숫자 10자리여야 합니다. (예: 123-45-67890)');
  return digits;
}

export function formatBusinessNumber(v: string | null): string | null {
  return v && v.length === 10 ? `${v.slice(0, 3)}-${v.slice(3, 5)}-${v.slice(5)}` : v;
}

/** 태그: 공백 정리·중복 제거 */
export function normalizeTags(tags: string[] | undefined): string[] | undefined {
  if (!tags) return undefined;
  return [...new Set(tags.map((t) => t.trim().replace(/^#/, '')).filter(Boolean))];
}

/** CSV 셀: 스프레드시트 수식 주입 방지 + 따옴표 처리 (재무 CSV 와 같은 규칙) */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return '﻿' + [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
}
