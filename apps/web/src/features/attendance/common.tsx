'use client';
import { Badge } from '@/components/ui/badge';

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  ANNUAL: '연차', HALF_AM: '오전 반차', HALF_PM: '오후 반차', SICK: '병가', FAMILY_EVENT: '경조사', OFFICIAL: '공가', UNPAID: '무급휴가', OTHER: '기타 휴가',
};
export const LEAVE_TYPES = Object.keys(LEAVE_TYPE_LABELS);

export interface DayMetrics {
  workMinutes: number;
  requiredMinutes: number;
  overtimeMinutes: number;
  nightMinutes: number;
  holidayMinutes: number;
  late: boolean;
  short: boolean;
  missingOut: boolean;
  absent: boolean;
  workday: boolean;
}
export interface Rec {
  workDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  clockInOffice: boolean;
  clockOutOffice: boolean;
  adjusted: boolean;
  note: string | null;
}
export interface Today {
  date: string;
  record: Rec | null;
  openYesterday: Rec | null;
  leave: { type: string; label: string } | null;
  metrics: DayMetrics;
  policy: { earliestStart: string; latestStart: string; dailyMinutes: number; breakMinutes: number; officeIpsSet: boolean };
}
export interface DayRow extends Omit<Rec, 'workDate'> {
  date: string;
  leave: { type: string; label: string } | null;
  metrics: DayMetrics;
}
export interface MonthSummary {
  workMinutes: number;
  overtimeMinutes: number;
  nightMinutes: number;
  holidayMinutes: number;
  workDays: number;
  attendedDays: number;
  lateCount: number;
  shortCount: number;
  missingOutCount: number;
  absentCount: number;
  leaveDays: number;
  weeks: { weekStart: string; workMinutes: number; over52: boolean }[];
}
export interface Member {
  userId: string;
  name: string;
  email: string;
  title: string | null;
  department: string | null;
  roleKey: string;
  hireDate: string | null;
}
export interface Correction {
  id: string;
  userId: string;
  userName: string | null;
  workDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  reason: string;
  status: string;
  before: { clockInAt?: string | null; clockOutAt?: string | null } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  canDecide?: boolean;
}
export interface LeaveRequest {
  id: string;
  userId: string;
  userName: string;
  type: string;
  typeLabel: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: string;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  canDecide: boolean;
}
export interface Balance {
  year: number;
  granted: number;
  used: number;
  adjusted: number;
  remaining: number;
  pending: number;
  available: number;
}
export interface Policy {
  earliestStart: string;
  latestStart: string;
  dailyMinutes: number;
  breakMinutes: number;
  officeIps: string[];
  holidays: string[];
  deductTypes: string[];
  accrualStart: string;
  accrualExcludeRoles: string[];
  promotionFirstDate: string;
  promotionSecondDate: string;
  promotionReplyDays: number;
}
export interface MonthClose {
  month: string;
  closed: boolean;
  closedAt: string | null;
  closedBy: string | null;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
}
export interface Promotion {
  id: string;
  userId: string;
  year: number;
  round: number;
  kind: 'NOTICE' | 'PLAN' | 'DESIGNATION';
  unusedDays: number;
  dates: string[];
  memo: string | null;
  dueDate: string | null;
  auto: boolean;
  deliveredAt: string | null;
  createdAt: string;
}

const KST = 'Asia/Seoul';

/** 한국 시각 HH:mm (다른 날이면 날짜도 붙임) */
export function hm(iso: string | null | undefined, workDate?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  const t = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  const day = kstYmd(d);
  return workDate && day !== workDate ? `${t} (+1)` : t;
}

export function kstYmd(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function thisMonth(): string {
  return kstYmd().slice(0, 7);
}

export function shiftMonth(month: string, d: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 분 → "8시간 5분" */
export function dur(min: number): string {
  if (!min) return '0분';
  const sign = min < 0 ? '-' : '';
  const a = Math.abs(min);
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `${sign}${h ? `${h}시간` : ''}${h && m ? ' ' : ''}${m ? `${m}분` : ''}`;
}

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
export function dow(ymd: string): string {
  return DOW[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
}

/** 한국 날짜 + "HH:mm" → ISO */
export function kstIso(date: string, time: string): string {
  return new Date(`${date}T${time}:00+09:00`).toISOString();
}

export function days(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(1)}일`;
}

const STATUS: Record<string, { label: string; variant: 'warning' | 'success' | 'danger' | 'muted' }> = {
  PENDING: { label: '대기', variant: 'warning' },
  APPROVED: { label: '승인', variant: 'success' },
  REJECTED: { label: '반려', variant: 'danger' },
  CANCELLED: { label: '취소', variant: 'muted' },
};
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, variant: 'muted' as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

/** 하루 상태 배지들 */
export function DayBadges({ row }: { row: Pick<DayRow, 'leave' | 'metrics' | 'adjusted' | 'clockInAt'> }) {
  const m = row.metrics;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {row.leave && <Badge variant="info">{row.leave.label}</Badge>}
      {m.late && <Badge variant="warning">지각</Badge>}
      {m.missingOut && <Badge variant="warning">퇴근 누락</Badge>}
      {m.short && !m.missingOut && <Badge variant="warning">근무 부족</Badge>}
      {m.absent && <Badge variant="danger">결근</Badge>}
      {m.overtimeMinutes > 0 && <Badge variant="muted">연장 {dur(m.overtimeMinutes)}</Badge>}
      {m.nightMinutes > 0 && <Badge variant="muted">야간 {dur(m.nightMinutes)}</Badge>}
      {m.holidayMinutes > 0 && <Badge variant="muted">휴일 {dur(m.holidayMinutes)}</Badge>}
      {row.adjusted && <Badge variant="outline">정정됨</Badge>}
    </span>
  );
}

/** 마감 정보 한 줄: "마감됨 · 홍길동 · 2027-01-03 10:00" */
export function closeLabel(c: MonthClose): string {
  if (!c.closed) return c.reopenedAt ? `마감 해제됨 · ${c.reopenedBy ?? ''} · ${stamp(c.reopenedAt)}${c.reopenReason ? ` · 사유: ${c.reopenReason}` : ''}` : '미마감';
  return `마감됨 · ${c.closedBy ?? ''} · ${c.closedAt ? stamp(c.closedAt) : ''}`;
}

/** 한국 시각 YYYY-MM-DD HH:mm */
export function stamp(iso: string): string {
  return `${kstYmd(new Date(iso))} ${hm(iso)}`;
}
