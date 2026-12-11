/**
 * 근태·연차 계산 규칙 (순수 함수). 모든 날짜는 한국 시간(KST, UTC+9) 기준이다.
 * - 날짜는 'YYYY-MM-DD' 문자열, DB 의 DATE 열은 UTC 자정 Date 로 주고받는다.
 */

export type LeaveTypeKey = 'ANNUAL' | 'HALF_AM' | 'HALF_PM' | 'SICK' | 'FAMILY_EVENT' | 'OFFICIAL' | 'UNPAID' | 'OTHER';

export const LEAVE_TYPE_LABELS: Record<LeaveTypeKey, string> = {
  ANNUAL: '연차',
  HALF_AM: '오전 반차',
  HALF_PM: '오후 반차',
  SICK: '병가',
  FAMILY_EVENT: '경조사',
  OFFICIAL: '공가',
  UNPAID: '무급휴가',
  OTHER: '기타 휴가',
};

export interface AttendancePolicy {
  /** 출근 인정 시작 시각 — 이보다 일찍 찍어도 근무시간은 이 시각부터 센다 */
  earliestStart: string;
  /** 이 시각이 지나 출근하면 지각 */
  latestStart: string;
  /** 하루 소정 근로시간(분, 휴게 제외) */
  dailyMinutes: number;
  /** 휴게시간(분) — 6시간 이상 머문 날 자동 차감 */
  breakMinutes: number;
  /** 사무실로 볼 접속 IP (정확히 일치 또는 a.b.c. 로 끝나는 접두어) */
  officeIps: string[];
  /** 휴무일 (주말 외 공휴일·회사 휴일) */
  holidays: string[];
  /** 연차에서 차감하는 휴가 종류 */
  deductTypes: LeaveTypeKey[];
  /** 자동 부여(월차·연차)를 시작하는 날짜. 그 전 기간은 소급하지 않는다 */
  accrualStart: string;
  /** 자동 부여에서 빼는 역할 (대표 등). 연차 사용 촉진 대상에서도 뺀다 */
  accrualExcludeRoles: string[];
  /** 연차 사용 촉진 1차 통보일 (MM-DD, 회계연도 끝 6개월 전) */
  promotionFirstDate: string;
  /** 연차 사용 촉진 2차 통보일 (MM-DD, 회계연도 끝 2개월 전) */
  promotionSecondDate: string;
  /** 1차 통보 뒤 사용 계획을 내야 하는 기한(일) */
  promotionReplyDays: number;
}

/** 2026년 말~2027년 공휴일(대체공휴일 포함). 선거일 등은 정해지면 설정 화면에서 추가 */
export const DEFAULT_HOLIDAYS = [
  '2026-12-25',
  '2027-01-01',
  '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-03-01',
  '2027-05-01',
  '2027-05-05',
  '2027-05-13',
  '2027-06-06',
  '2027-08-15', '2027-08-16',
  '2027-09-14', '2027-09-15', '2027-09-16',
  '2027-10-03', '2027-10-04',
  '2027-10-09', '2027-10-11',
  '2027-12-25', '2027-12-27',
];

export const DEFAULT_POLICY: AttendancePolicy = {
  earliestStart: '08:00',
  latestStart: '11:00',
  dailyMinutes: 480,
  breakMinutes: 60,
  officeIps: [],
  holidays: DEFAULT_HOLIDAYS,
  deductTypes: ['ANNUAL', 'HALF_AM', 'HALF_PM'],
  accrualStart: '2027-01-01',
  accrualExcludeRoles: ['OWNER'],
  promotionFirstDate: '07-01',
  promotionSecondDate: '11-01',
  promotionReplyDays: 10,
};

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const LEAVE_KEYS = Object.keys(LEAVE_TYPE_LABELS) as LeaveTypeKey[];

/** 저장된 값(JSON)을 검증해 정책으로. 잘못된 항목은 기본값으로 */
export function normalizePolicy(raw: unknown): AttendancePolicy {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof AttendancePolicy, unknown>>;
  const str = (x: unknown, re: RegExp, d: string) => (typeof x === 'string' && re.test(x) ? x : d);
  const int = (x: unknown, min: number, max: number, d: number) => (Number.isInteger(x) && (x as number) >= min && (x as number) <= max ? (x as number) : d);
  const list = (x: unknown, ok: (s: string) => boolean, d: string[]) =>
    Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string' && ok(s)))].slice(0, 400) : d;
  const p: AttendancePolicy = {
    earliestStart: str(v.earliestStart, HM, DEFAULT_POLICY.earliestStart),
    latestStart: str(v.latestStart, HM, DEFAULT_POLICY.latestStart),
    dailyMinutes: int(v.dailyMinutes, 60, 720, DEFAULT_POLICY.dailyMinutes),
    breakMinutes: int(v.breakMinutes, 0, 180, DEFAULT_POLICY.breakMinutes),
    officeIps: list(v.officeIps, isIpPattern, []),
    holidays: list(v.holidays, isYmd, DEFAULT_POLICY.holidays).sort(),
    deductTypes: list(v.deductTypes, (s) => LEAVE_KEYS.includes(s as LeaveTypeKey), DEFAULT_POLICY.deductTypes) as LeaveTypeKey[],
    accrualStart: str(v.accrualStart, YMD, DEFAULT_POLICY.accrualStart),
    accrualExcludeRoles: list(v.accrualExcludeRoles, (s) => /^[A-Z_]{2,32}$/.test(s), DEFAULT_POLICY.accrualExcludeRoles),
    promotionFirstDate: str(v.promotionFirstDate, MD, DEFAULT_POLICY.promotionFirstDate),
    promotionSecondDate: str(v.promotionSecondDate, MD, DEFAULT_POLICY.promotionSecondDate),
    promotionReplyDays: int(v.promotionReplyDays, 1, 60, DEFAULT_POLICY.promotionReplyDays),
  };
  if (p.latestStart < p.earliestStart) p.latestStart = p.earliestStart;
  if (p.promotionSecondDate <= p.promotionFirstDate) {
    p.promotionFirstDate = DEFAULT_POLICY.promotionFirstDate;
    p.promotionSecondDate = DEFAULT_POLICY.promotionSecondDate;
  }
  return p;
}

export function isYmd(s: string): boolean {
  if (!YMD.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 정확한 IPv4/IPv6 주소 또는 '1.2.3.' 형태의 IPv4 접두어 */
export function isIpPattern(s: string): boolean {
  if (s.length > 64) return false;
  if (/^(\d{1,3}\.){1,3}$/.test(s)) return s.split('.').filter(Boolean).every((n) => Number(n) <= 255);
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every((n) => Number(n) <= 255);
  return /^[0-9a-f:]+$/i.test(s) && s.includes(':');
}

export function isOfficeIp(ip: string | null | undefined, patterns: string[]): boolean {
  if (!ip) return false;
  const v = ip.replace(/^::ffff:/, '').toLowerCase();
  return patterns.some((p) => (p.endsWith('.') ? v.startsWith(p) : v === p.toLowerCase()));
}

// ───────────── 날짜 도우미 (KST) ─────────────

const KST = 9 * 3600_000;

/** 시각 → 한국 날짜 */
export function kstDate(d: Date): string {
  return new Date(d.getTime() + KST).toISOString().slice(0, 10);
}

/** 시각 → 한국 시:분 */
export function kstHm(d: Date): string {
  return new Date(d.getTime() + KST).toISOString().slice(11, 16);
}

/** 한국 날짜 + 시:분 → 시각 */
export function kstAt(date: string, hm: string): Date {
  return new Date(`${date}T${hm}:00+09:00`);
}

/** 'YYYY-MM-DD' ↔ DB DATE(UTC 자정) */
export function dateOnly(s: string): Date {
  return new Date(`${s}T00:00:00Z`);
}
export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  return ymd(new Date(dateOnly(s).getTime() + n * 86400_000));
}

/** 같은 일자로 n개월 뒤 (말일 넘치면 그 달 말일) */
export function addMonths(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function dayOfWeek(s: string): number {
  return dateOnly(s).getUTCDay();
}

/** 그 주 월요일 */
export function weekStart(s: string): string {
  const dow = dayOfWeek(s);
  return addDays(s, dow === 0 ? -6 : 1 - dow);
}

export function isWorkday(s: string, holidays: Set<string> | string[]): boolean {
  const h = holidays instanceof Set ? holidays : new Set(holidays);
  const dow = dayOfWeek(s);
  return dow !== 0 && dow !== 6 && !h.has(s);
}

export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

// ───────────── 휴가 일수 ─────────────

export function isHalfDay(t: LeaveTypeKey): boolean {
  return t === 'HALF_AM' || t === 'HALF_PM';
}

/** 신청 기간의 휴가 일수: 주말·휴무일 제외, 반차는 0.5 (하루만) */
export function leaveDays(type: LeaveTypeKey, start: string, end: string, holidays: string[]): number {
  const h = new Set(holidays);
  if (isHalfDay(type)) return start === end && isWorkday(start, h) ? 0.5 : 0;
  return eachDate(start, end).filter((d) => isWorkday(d, h)).length;
}

// ───────────── 하루 근무 판정 ─────────────

export interface DayInput {
  date: string;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  /** 그날 승인된 휴가 (없으면 null) */
  leave: LeaveTypeKey | null;
}

export interface DayMetrics {
  /** 휴게 제외 근무 분 */
  workMinutes: number;
  /** 그날 채워야 할 분 (휴가면 줄어듦) */
  requiredMinutes: number;
  /** 연장 근로 분. 근무일: (평일 몫 − 소정) 초과분, 휴일: 하루 소정(8시간) 넘긴 휴일 근로 */
  overtimeMinutes: number;
  /** 야간 근로 분 (22:00~06:00 KST 에 걸친 근무) */
  nightMinutes: number;
  /** 휴일 근로 분 (주말·정책 휴무일 날짜에 걸친 근무) */
  holidayMinutes: number;
  late: boolean;
  short: boolean;
  missingOut: boolean;
  /** 근무일인데 출근 기록도 휴가도 없음 */
  absent: boolean;
  workday: boolean;
}

export function dayMetrics(input: DayInput, policy: AttendancePolicy, today: string): DayMetrics {
  const workday = isWorkday(input.date, policy.holidays);
  const fullLeave = !!input.leave && !isHalfDay(input.leave);
  const half = !!input.leave && isHalfDay(input.leave);
  const required = !workday || fullLeave ? 0 : half ? Math.round(policy.dailyMinutes / 2) : policy.dailyMinutes;

  let work = 0;
  let night = 0;
  let holiday = 0;
  if (input.clockInAt && input.clockOutAt) {
    const start = Math.max(input.clockInAt.getTime(), kstAt(input.date, policy.earliestStart).getTime());
    const end = input.clockOutAt.getTime();
    const span = Math.max(0, Math.floor((end - start) / 60_000));
    const brk = span >= 360 ? policy.breakMinutes : 0;
    work = Math.max(0, span - brk);
    if (end > start) {
      // 야간: 전날·당일·다음 날의 22:00~06:00 구간과 겹치는 분 (휴게는 낮에 쓴 것으로 본다)
      for (const d of [addDays(input.date, -1), input.date, addDays(input.date, 1)]) {
        night += overlapMinutes(start, end, kstAt(d, '22:00').getTime(), kstAt(addDays(d, 1), '06:00').getTime());
      }
      // 휴일: 주말·휴무일 날짜(0~24시)에 걸친 분. 근무일 자체가 휴일이면 휴게를 거기서 뺀다
      for (const d of eachDate(kstDate(new Date(start)), kstDate(new Date(end - 1)))) {
        if (!isWorkday(d, policy.holidays)) holiday += overlapMinutes(start, end, kstAt(d, '00:00').getTime(), kstAt(addDays(d, 1), '00:00').getTime());
      }
      if (!workday) holiday = Math.max(0, holiday - brk);
      night = Math.min(night, work);
      holiday = Math.min(holiday, work);
    }
  }
  // 오전 반차면 지각 기준을 반나절(소정 근로의 절반 + 휴게 없음) 뒤로 미룬다
  const latest = kstAt(input.date, policy.latestStart).getTime() + (input.leave === 'HALF_AM' ? (policy.dailyMinutes / 2) * 60_000 : 0);
  const late = workday && !fullLeave && !!input.clockInAt && input.clockInAt.getTime() > latest;
  const missingOut = !!input.clockInAt && !input.clockOutAt && input.date < today;
  const short = workday && required > 0 && !!input.clockInAt && !!input.clockOutAt && work < required;
  const absent = workday && required > 0 && !input.clockInAt && input.date < today;
  return {
    workMinutes: work,
    requiredMinutes: required,
    // 휴일 근로는 따로 세고, 휴일에 소정 근로시간을 넘긴 부분만 연장(휴일 연장)으로 더한다
    overtimeMinutes: Math.max(0, work - holiday - required) + Math.max(0, holiday - policy.dailyMinutes),
    nightMinutes: night,
    holidayMinutes: holiday,
    late,
    short,
    missingOut,
    absent,
    workday,
  };
}

/** 두 구간이 겹치는 분 (밀리초 경계) */
export function overlapMinutes(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.floor((Math.min(a1, b1) - Math.max(a0, b0)) / 60_000));
}

/** 주 52시간(휴게 제외) */
export const WEEKLY_LIMIT_MINUTES = 52 * 60;

// ───────────── 연차 자동 부여 (회계연도 기준) ─────────────

export interface Accrual {
  sourceKey: string;
  year: number;
  /** 부여일 (이 날짜가 지나야 부여) */
  date: string;
  days: number;
  note: string;
}

/**
 * 회계연도(1월 1일) 기준 자동 부여 목록.
 * - 입사 1년 미만: 입사일로부터 매달 1일 (최대 11일, 개근 여부는 관리자가 조정)
 * - 입사 다음 해 1월 1일: 15일 × 입사 해의 재직일수/연간일수 (0.5일 단위 올림)
 * - 그 뒤 매년 1월 1일: 15일, 회계연도 근속(입사 해 = 1년차) 3년차부터 2년마다 +1, 최대 25일
 * accrualStart 이전 부여분은 만들지 않는다(소급 없음).
 */
export function accrualsFor(hireDate: string, today: string, accrualStart: string): Accrual[] {
  const out: Accrual[] = [];
  if (!isYmd(hireDate) || hireDate > today) return out;
  for (let m = 1; m <= 11; m++) {
    const d = addMonths(hireDate, m);
    if (d > today) break;
    if (d < accrualStart) continue;
    out.push({ sourceKey: `monthly:${m}`, year: Number(d.slice(0, 4)), date: d, days: 1, note: `입사 ${m}개월 월차` });
  }
  const hireYear = Number(hireDate.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  for (let y = hireYear + 1; y <= thisYear; y++) {
    const jan1 = `${y}-01-01`;
    if (jan1 < accrualStart || jan1 > today) continue;
    let days: number;
    let note: string;
    if (y === hireYear + 1) {
      const yearDays = (Date.UTC(hireYear + 1, 0, 1) - Date.UTC(hireYear, 0, 1)) / 86400_000;
      const worked = (Date.UTC(hireYear + 1, 0, 1) - dateOnly(hireDate).getTime()) / 86400_000;
      days = Math.ceil(((15 * worked) / yearDays) * 2) / 2;
      note = `${y}년 연차 (입사 첫해 ${worked}일 비례)`;
    } else {
      // 입사 해를 1년차로 세는 회계연도 근속: 3년차부터 2년마다 +1
      const n = y - hireYear;
      days = Math.min(25, 15 + Math.floor((n - 1) / 2));
      note = `${y}년 연차`;
    }
    out.push({ sourceKey: `annual:${y}`, year: y, date: jan1, days, note });
  }
  return out;
}

// ───────────── 연차 사용 촉진 (근로기준법 제61조) ─────────────

/**
 * 오늘 실행할 촉진 차수. 통보일 당일부터 14일 안에만 (크론이 하루 이틀 놓쳐도 따라잡되,
 * 도입 시점에 지난 차수를 뒤늦게 보내지는 않는다). 둘 다 아니면 null
 */
export function promotionRoundDue(today: string, policy: Pick<AttendancePolicy, 'promotionFirstDate' | 'promotionSecondDate'>): 1 | 2 | null {
  const y = today.slice(0, 4);
  const within = (md: string) => {
    const d = `${y}-${md}`;
    return isYmd(d) && today >= d && today <= addDays(d, 13);
  };
  if (within(policy.promotionSecondDate)) return 2;
  if (within(policy.promotionFirstDate)) return 1;
  return null;
}
