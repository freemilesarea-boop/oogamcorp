'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Lock, LockOpen, Pencil } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { ClockCard } from './clock-card';
import {
  closeLabel, DayBadges, dow, dur, hm, kstIso, kstYmd, shiftMonth, StatusBadge, thisMonth, type Correction, type DayRow, type Member, type MonthClose, type MonthSummary, type Policy,
} from './common';

type Tab = 'me' | 'team' | 'approvals' | 'policy';
const TAB_LABELS: Record<Tab, string> = { me: '내 근태', team: '팀 현황', approvals: '수정 요청 승인', policy: '근무 정책' };

interface Board {
  date: string;
  workday: boolean;
  counts: { in: number; out: number; leave: number; notIn: number };
  rows: { member: Member; status: 'IN' | 'OUT' | 'LEAVE' | 'NOT_IN' | 'OFF'; record: { clockInAt: string | null; clockOutAt: string | null; clockInOffice: boolean } | null; leave: { label: string } | null; metrics: DayRow['metrics'] }[];
}

export function AttendanceView() {
  const can = useCan();
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const manager = can('attendance.manage');
  const board = useQuery({ queryKey: ['attendance', 'board', kstYmd()], queryFn: () => apiGet<Board>('/attendance/team/board') });
  const approvals = useQuery({ queryKey: ['attendance', 'corrections', 'approvals'], queryFn: () => apiGet<Correction[]>('/attendance/corrections', { view: 'approvals' }) });
  const hasTeam = manager || (board.data?.rows.length ?? 0) > 1;
  const tabs: Tab[] = ['me', ...(hasTeam ? (['team', 'approvals'] as Tab[]) : []), ...(manager ? (['policy'] as Tab[]) : [])];
  const raw = (sp.get('tab') as Tab) || 'me';
  const tab: Tab = tabs.includes(raw) ? raw : raw === 'approvals' && (approvals.data?.length ?? 0) > 0 ? 'approvals' : 'me';
  const setTab = (t: string) => {
    const p = new URLSearchParams(sp.toString());
    if (t === 'me') p.delete('tab'); else p.set('tab', t);
    router.replace(`${pathname}${p.toString() ? `?${p}` : ''}`, { scroll: false });
  };
  const visibleTabs = tab === 'approvals' && !tabs.includes('approvals') ? [...tabs, 'approvals' as Tab] : tabs;

  return (
    <>
      {visibleTabs.length > 1 && (
        <Tabs value={tab} onValueChange={setTab} className="mb-4">
          <TabsList>
            {visibleTabs.map((t) => (
              <TabsTrigger noPanel key={t} value={t}>
                {TAB_LABELS[t]}
                {t === 'approvals' && !!approvals.data?.length && <span className="rounded-full bg-foreground px-1.5 text-[10px] text-background tabular-nums">{approvals.data.length}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {tab === 'me' && <MyAttendance />}
      {tab === 'team' && <TeamAttendance board={board.data} />}
      {tab === 'approvals' && <CorrectionApprovals />}
      {tab === 'policy' && <PolicyForm />}
    </>
  );
}

// ───────────── 내 근태 ─────────────

function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const [y, m] = month.split('-');
  return (
    <div className="flex items-center gap-1">
      <Button size="icon-sm" variant="ghost" aria-label="이전 달" onClick={() => onChange(shiftMonth(month, -1))}><ChevronLeft /></Button>
      <span className="min-w-24 text-center text-sm font-medium tabular-nums">{y}년 {Number(m)}월</span>
      <Button size="icon-sm" variant="ghost" aria-label="다음 달" disabled={month >= thisMonth()} onClick={() => onChange(shiftMonth(month, 1))}><ChevronRight /></Button>
    </div>
  );
}

function SummaryTiles({ s }: { s: MonthSummary }) {
  const over = s.weeks.filter((w) => w.over52);
  const tiles: [string, string, boolean?][] = [
    ['근무 시간', dur(s.workMinutes)],
    ['출근일 / 근무일', `${s.attendedDays} / ${s.workDays}일`],
    ['연장', dur(s.overtimeMinutes)],
    ['야간', dur(s.nightMinutes)],
    ['휴일 근무', dur(s.holidayMinutes)],
    ['지각', `${s.lateCount}회`, s.lateCount > 0],
    ['퇴근 누락', `${s.missingOutCount}회`, s.missingOutCount > 0],
    ['결근', `${s.absentCount}일`, s.absentCount > 0],
    ['휴가', `${s.leaveDays}일`],
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-9">
        {tiles.map(([label, value, warn]) => (
          <div key={label} className="rounded-lg border border-border px-3 py-2">
            <p className="text-[11px] text-muted-foreground">{label}</p>
            <p className={cn('text-sm font-semibold tabular-nums', warn && 'text-amber-700 dark:text-amber-400')}>{value}</p>
          </div>
        ))}
      </div>
      {over.length > 0 && (
        <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">
          주 52시간을 넘긴 주가 있습니다: {over.map((w) => `${w.weekStart} 주 (${dur(w.workMinutes)})`).join(', ')}
        </p>
      )}
    </>
  );
}

function MonthTable({ days, onFix }: { days: DayRow[]; onFix?: (d: DayRow) => void }) {
  const today = kstYmd();
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <THead>
          <TR>
            <TH>날짜</TH>
            <TH>출근</TH>
            <TH>퇴근</TH>
            <TH>근무</TH>
            <TH>상태</TH>
            {onFix && <TH className="w-12"><span className="sr-only">수정 요청</span></TH>}
          </TR>
        </THead>
        <TBody>
          {days.filter((d) => d.date <= today).slice().reverse().map((d) => (
            <TR key={d.date} className={cn(!d.metrics.workday && !d.clockInAt && 'text-muted-foreground')}>
              <TD className="whitespace-nowrap tabular-nums">{d.date.slice(5)} ({dow(d.date)})</TD>
              <TD className="tabular-nums">{hm(d.clockInAt)}</TD>
              <TD className="tabular-nums">{hm(d.clockOutAt, d.date)}</TD>
              <TD className="tabular-nums">{d.clockInAt ? dur(d.metrics.workMinutes) : '-'}</TD>
              <TD><DayBadges row={d} /></TD>
              {onFix && (
                <TD>
                  <Button size="icon-sm" variant="ghost" aria-label={`${d.date} 수정 요청`} title="수정 요청" onClick={() => onFix(d)}><Pencil /></Button>
                </TD>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

function MyAttendance() {
  const qc = useQueryClient();
  const [month, setMonth] = useState(thisMonth());
  const [fix, setFix] = useState<DayRow | null>(null);
  const data = useQuery({ queryKey: ['attendance', 'month', 'me', month], queryFn: () => apiGet<{ days: DayRow[]; summary: MonthSummary; close: MonthClose }>('/attendance/month', { month }) });
  const mine = useQuery({ queryKey: ['attendance', 'corrections', 'mine'], queryFn: () => apiGet<Correction[]>('/attendance/corrections') });
  const cancel = useMutation({
    mutationFn: (id: string) => apiDelete(`/attendance/corrections/${id}`),
    onSuccess: () => { toast.success('수정 요청을 취소했습니다.'); qc.invalidateQueries({ queryKey: ['attendance'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-6">
      <ClockCard />
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">월별 기록</h2>
          <MonthNav month={month} onChange={setMonth} />
          {data.data && <CloseBadge close={data.data.close} />}
        </div>
        {data.error ? <ErrorState error={data.error} /> : !data.data ? <LoadingRows /> : (
          <>
            {data.data.close.closed && (
              <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">이 달 근태는 마감되어 수정 요청을 보낼 수 없습니다. 고칠 내용이 있으면 근태 관리자에게 마감 해제를 요청해 주세요.</p>
            )}
            <SummaryTiles s={data.data.summary} />
            <MonthTable days={data.data.days} onFix={data.data.close.closed ? undefined : setFix} />
          </>
        )}
      </section>
      {!!mine.data?.length && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">내 수정 요청</h2>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {mine.data.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="tabular-nums">{c.workDate}</span>
                <span className="text-muted-foreground">출근 {hm(c.clockInAt)} · 퇴근 {hm(c.clockOutAt, c.workDate)}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.reason}</span>
                {c.decisionNote && <span className="text-xs text-muted-foreground">“{c.decisionNote}”</span>}
                <StatusBadge status={c.status} />
                {c.status === 'PENDING' && <Button size="sm" variant="ghost" onClick={() => cancel.mutate(c.id)}>취소</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {fix && <CorrectionDialog day={fix} onClose={() => setFix(null)} />}
    </div>
  );
}

function CorrectionDialog({ day, onClose }: { day: DayRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [inT, setIn] = useState(day.clockInAt ? hm(day.clockInAt) : '');
  const [outT, setOut] = useState(day.clockOutAt ? hm(day.clockOutAt).slice(0, 5) : '');
  const [nextDay, setNextDay] = useState(!!day.clockOutAt && hm(day.clockOutAt, day.date).includes('+1'));
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const outDate = nextDay ? new Date(new Date(`${day.date}T00:00:00Z`).getTime() + 86400_000).toISOString().slice(0, 10) : day.date;
      return apiPost('/attendance/corrections', {
        workDate: day.date,
        clockInAt: inT && inT !== (day.clockInAt ? hm(day.clockInAt) : '') ? kstIso(day.date, inT) : undefined,
        clockOutAt: outT && outT !== (day.clockOutAt ? hm(day.clockOutAt).slice(0, 5) : '') ? kstIso(outDate, outT) : undefined,
        reason,
      });
    },
    onSuccess: () => { toast.success('수정 요청을 보냈습니다. 승인되면 기록이 바뀝니다.'); qc.invalidateQueries({ queryKey: ['attendance'] }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{day.date} ({dow(day.date)}) 출퇴근 수정 요청</DialogTitle>
          <DialogDescription>바꿀 시각만 입력하세요. 부서장 또는 근태 관리자가 승인하면 반영됩니다.</DialogDescription>
        </DialogHeader>
        <form id="fix" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="출근 시각" htmlFor="fix-in"><Input id="fix-in" type="time" value={inT} onChange={(e) => setIn(e.target.value)} /></Field>
            <Field label="퇴근 시각" htmlFor="fix-out"><Input id="fix-out" type="time" value={outT} onChange={(e) => setOut(e.target.value)} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={nextDay} onChange={(e) => setNextDay(e.target.checked)} /> 퇴근이 다음 날 새벽이었어요
          </label>
          <Field label="사유" htmlFor="fix-reason"><Textarea id="fix-reason" required minLength={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예: 출근 버튼을 깜빡했습니다" /></Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>닫기</Button>
          <Button type="submit" form="fix" disabled={save.isPending || reason.trim().length < 2}>요청 보내기</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 팀 현황 ─────────────

const BOARD_STATUS: Record<Board['rows'][number]['status'], { label: string; variant: 'success' | 'muted' | 'info' | 'warning' | 'outline' }> = {
  IN: { label: '근무 중', variant: 'success' },
  OUT: { label: '퇴근', variant: 'muted' },
  LEAVE: { label: '휴가', variant: 'info' },
  NOT_IN: { label: '미출근', variant: 'warning' },
  OFF: { label: '휴무', variant: 'outline' },
};

function CloseBadge({ close }: { close: MonthClose }) {
  if (!close.closed) return close.reopenedAt ? <Badge variant="outline" title={closeLabel(close)}>마감 해제됨</Badge> : null;
  return <Badge variant="muted" title={closeLabel(close)}><Lock className="size-3" /> 마감됨 · {close.closedBy}</Badge>;
}

function TeamAttendance({ board }: { board?: Board }) {
  const [month, setMonth] = useState(thisMonth());
  const [view, setView] = useState<Member | null>(null);
  const can = useCan();
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ['attendance', 'team', month], queryFn: () => apiGet<{ rows: { member: Member; summary: MonthSummary }[]; close: MonthClose }>('/attendance/team/month', { month }) });
  const close = team.data?.close;
  const toggle = useMutation({
    mutationFn: (reason?: string) => (reason === undefined ? apiPost<MonthClose>('/attendance/close', { month }) : apiPost<MonthClose>('/attendance/close/reopen', { month, reason })),
    onSuccess: (c) => { toast.success(c.closed ? `${month} 근태를 마감했습니다.` : `${month} 마감을 해제했습니다.`); qc.invalidateQueries({ queryKey: ['attendance'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const manager = can('attendance.manage');
  return (
    <div className="space-y-6">
      {board && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <h2 className="text-base font-semibold">오늘 현황</h2>
            <Badge variant="success">근무 중 {board.counts.in}</Badge>
            <Badge variant="muted">퇴근 {board.counts.out}</Badge>
            <Badge variant="info">휴가 {board.counts.leave}</Badge>
            <Badge variant="warning">미출근 {board.counts.notIn}</Badge>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {board.rows.map((r) => (
              <li key={r.member.userId} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{r.member.name}</span>
                  <span className="ml-1 text-xs text-muted-foreground">{r.member.department ?? ''}</span>
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{r.record?.clockInAt ? `${hm(r.record.clockInAt)}~${r.record.clockOutAt ? hm(r.record.clockOutAt, board.date) : ''}` : ''}</span>
                {r.metrics.late && <Badge variant="warning">지각</Badge>}
                <Badge variant={BOARD_STATUS[r.status].variant}>{r.leave && r.status !== 'LEAVE' ? r.leave.label : BOARD_STATUS[r.status].label}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">월별 리포트</h2>
          <MonthNav month={month} onChange={setMonth} />
          {close && <CloseBadge close={close} />}
          {manager && (
            <div className="ml-auto flex flex-wrap gap-2">
              {close && !close.closed && month < thisMonth() && (
                <Button size="sm" variant="outline" disabled={toggle.isPending} onClick={() => window.confirm(`${month} 근태를 마감할까요? 마감하면 이 달의 출퇴근 수정 요청·승인이 막힙니다.`) && toggle.mutate(undefined)}>
                  <Lock /> 월 마감
                </Button>
              )}
              {close?.closed && (
                <Button size="sm" variant="outline" disabled={toggle.isPending} onClick={() => {
                  const reason = window.prompt('마감 해제 사유 (감사 로그에 남습니다)');
                  if (reason && reason.trim().length >= 2) toggle.mutate(reason.trim());
                  else if (reason !== null) toast.error('사유를 2자 이상 입력해 주세요.');
                }}>
                  <LockOpen /> 마감 해제
                </Button>
              )}
              <Button size="sm" variant="outline" asChild>
                <a href={`/api/v1/attendance/export/payroll?month=${month}`} download title={close?.closed ? undefined : '미마감 달은 시트 이름에 (미마감)이 붙습니다'}>
                  <FileSpreadsheet /> 급여용 엑셀{close && !close.closed ? ' (미마감)' : ''}
                </a>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <a href={`/api/v1/attendance/export?month=${month}`} download><Download /> CSV</a>
              </Button>
            </div>
          )}
        </div>
        {close?.closed && <p className="text-xs text-muted-foreground">{closeLabel(close)}</p>}
        {team.error ? <ErrorState error={team.error} /> : !team.data ? <LoadingRows /> : team.data.rows.length === 0 ? <EmptyState title="볼 수 있는 직원이 없습니다." /> : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <THead>
                <TR>
                  <TH>이름</TH>
                  <TH>근무 시간</TH>
                  <TH>출근일</TH>
                  <TH>연장</TH>
                  <TH>야간</TH>
                  <TH>휴일</TH>
                  <TH>지각</TH>
                  <TH>퇴근 누락</TH>
                  <TH>결근</TH>
                  <TH>휴가</TH>
                </TR>
              </THead>
              <TBody>
                {team.data.rows.map(({ member: m, summary: s }) => (
                  <TR key={m.userId}>
                    <TD>
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => setView(m)}>{m.name}</button>
                      <div className="text-xs text-muted-foreground">{[m.department, m.title].filter(Boolean).join(' · ')}</div>
                    </TD>
                    <TD className="tabular-nums">{dur(s.workMinutes)}{s.weeks.some((w) => w.over52) && <Badge variant="danger" className="ml-1">52h 초과</Badge>}</TD>
                    <TD className="tabular-nums">{s.attendedDays}/{s.workDays}</TD>
                    <TD className="tabular-nums">{dur(s.overtimeMinutes)}</TD>
                    <TD className="tabular-nums">{dur(s.nightMinutes)}</TD>
                    <TD className="tabular-nums">{dur(s.holidayMinutes)}</TD>
                    <TD className={cn('tabular-nums', s.lateCount && 'text-amber-700 dark:text-amber-400')}>{s.lateCount}</TD>
                    <TD className={cn('tabular-nums', s.missingOutCount && 'text-amber-700 dark:text-amber-400')}>{s.missingOutCount}</TD>
                    <TD className={cn('tabular-nums', s.absentCount && 'text-red-700 dark:text-red-400')}>{s.absentCount}</TD>
                    <TD className="tabular-nums">{s.leaveDays}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </section>
      {view && <MemberMonthDialog member={view} month={month} onClose={() => setView(null)} />}
    </div>
  );
}

function MemberMonthDialog({ member, month, onClose }: { member: Member; month: string; onClose: () => void }) {
  const data = useQuery({ queryKey: ['attendance', 'month', member.userId, month], queryFn: () => apiGet<{ days: DayRow[]; summary: MonthSummary }>('/attendance/month', { month, userId: member.userId }) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{member.name} · {month.replace('-', '년 ')}월 근태</DialogTitle>
          <DialogDescription>열람 기록은 감사 로그에 남습니다.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[65vh] space-y-3 overflow-y-auto">
          {data.error ? <ErrorState error={data.error} /> : !data.data ? <LoadingRows /> : (
            <>
              <SummaryTiles s={data.data.summary} />
              <MonthTable days={data.data.days} />
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 수정 요청 승인 ─────────────

function CorrectionApprovals() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['attendance', 'corrections', 'approvals'], queryFn: () => apiGet<Correction[]>('/attendance/corrections', { view: 'approvals' }) });
  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: 'APPROVE' | 'REJECT'; note?: string }) => apiPost(`/attendance/corrections/${id}/decide`, { decision, note }),
    onSuccess: (_d, v) => { toast.success(v.decision === 'APPROVE' ? '승인했습니다.' : '반려했습니다.'); qc.invalidateQueries({ queryKey: ['attendance'] }); },
    onError: (e: Error) => { toast.error(e.message); qc.invalidateQueries({ queryKey: ['attendance'] }); },
  });
  if (list.error) return <ErrorState error={list.error} />;
  if (!list.data) return <LoadingRows />;
  if (!list.data.length) return <EmptyState title="처리할 출퇴근 수정 요청이 없습니다." />;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {list.data.map((c) => (
        <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm">
            <p><span className="font-medium">{c.userName}</span> · <span className="tabular-nums">{c.workDate} ({dow(c.workDate)})</span></p>
            <p className="text-muted-foreground tabular-nums">
              출근 {hm(c.before?.clockInAt)} → <b className="text-foreground">{c.clockInAt ? hm(c.clockInAt) : '그대로'}</b>
              {' · '}퇴근 {hm(c.before?.clockOutAt, c.workDate)} → <b className="text-foreground">{c.clockOutAt ? hm(c.clockOutAt, c.workDate) : '그대로'}</b>
            </p>
            <p className="text-muted-foreground">사유: {c.reason}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: c.id, decision: 'APPROVE' })}>승인</Button>
            <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => {
              const note = window.prompt('반려 사유 (선택)') ?? undefined;
              decide.mutate({ id: c.id, decision: 'REJECT', note: note || undefined });
            }}>반려</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ───────────── 근무 정책 ─────────────

function PolicyForm() {
  const qc = useQueryClient();
  const policy = useQuery({ queryKey: ['attendance', 'policy'], queryFn: () => apiGet<Policy>('/attendance/policy') });
  const [draft, setDraft] = useState<Partial<Record<'earliestStart' | 'latestStart' | 'dailyHours' | 'breakMinutes' | 'officeIps' | 'holidays' | 'promotionFirstDate' | 'promotionSecondDate' | 'promotionReplyDays', string>>>({});
  const save = useMutation({
    mutationFn: () => {
      const p = policy.data!;
      const lines = (v: string | undefined, fallback: string[]) => (v === undefined ? fallback : v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean));
      return apiPut<Policy>('/attendance/policy', {
        earliestStart: draft.earliestStart ?? p.earliestStart,
        latestStart: draft.latestStart ?? p.latestStart,
        dailyMinutes: draft.dailyHours !== undefined ? Math.round(Number(draft.dailyHours) * 60) : p.dailyMinutes,
        breakMinutes: draft.breakMinutes !== undefined ? Number(draft.breakMinutes) : p.breakMinutes,
        officeIps: lines(draft.officeIps, p.officeIps),
        holidays: lines(draft.holidays, p.holidays),
        promotionFirstDate: draft.promotionFirstDate ?? p.promotionFirstDate,
        promotionSecondDate: draft.promotionSecondDate ?? p.promotionSecondDate,
        promotionReplyDays: draft.promotionReplyDays !== undefined ? Number(draft.promotionReplyDays) : p.promotionReplyDays,
      });
    },
    onSuccess: (p) => { qc.setQueryData(['attendance', 'policy'], p); qc.invalidateQueries({ queryKey: ['attendance'] }); setDraft({}); toast.success('근무 정책을 저장했습니다.'); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (policy.error) return <ErrorState error={policy.error} />;
  if (!policy.data) return <LoadingRows />;
  const p = policy.data;
  const set = (k: keyof typeof draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  return (
    <form className="max-w-2xl space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="출근 인정 시작" htmlFor="p-early" hint="이 시각 전에 와도 이때부터 근무로 셉니다"><Input id="p-early" type="time" value={draft.earliestStart ?? p.earliestStart} onChange={set('earliestStart')} /></Field>
        <Field label="지각 기준 (코어타임 끝)" htmlFor="p-late" hint="이 시각 이후 출근은 지각"><Input id="p-late" type="time" value={draft.latestStart ?? p.latestStart} onChange={set('latestStart')} /></Field>
        <Field label="하루 근무 시간 (시간)" htmlFor="p-daily"><Input id="p-daily" type="number" min={1} max={12} step={0.5} value={draft.dailyHours ?? String(p.dailyMinutes / 60)} onChange={set('dailyHours')} /></Field>
        <Field label="휴게 시간 (분)" htmlFor="p-break" hint="6시간 이상 일한 날 자동으로 뺍니다"><Input id="p-break" type="number" min={0} max={180} step={10} value={draft.breakMinutes ?? String(p.breakMinutes)} onChange={set('breakMinutes')} /></Field>
      </div>
      <Field label="사무실 IP" htmlFor="p-ips" hint="한 줄에 하나. 끝이 .으로 끝나면 대역(예: 203.0.113.). 비워 두면 출근 위치를 구분하지 않습니다.">
        <Textarea id="p-ips" rows={3} value={draft.officeIps ?? p.officeIps.join('\n')} onChange={set('officeIps')} placeholder="203.0.113.10" />
      </Field>
      <Field label="휴무일 (공휴일·회사 휴무)" htmlFor="p-hol" hint="YYYY-MM-DD, 한 줄에 하나. 연차 일수 계산과 결근 판정에서 빠집니다.">
        <Textarea id="p-hol" rows={6} className="font-mono text-xs" value={draft.holidays ?? p.holidays.join('\n')} onChange={set('holidays')} />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">연차 사용 촉진 (근로기준법 제61조)</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="1차 통보일 (MM-DD)" htmlFor="p-promo1" hint="기본 07-01 (연말 6개월 전)">
            <Input id="p-promo1" pattern="(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])" value={draft.promotionFirstDate ?? p.promotionFirstDate} onChange={set('promotionFirstDate')} />
          </Field>
          <Field label="2차 통보일 (MM-DD)" htmlFor="p-promo2" hint="기본 11-01 (연말 2개월 전)">
            <Input id="p-promo2" pattern="(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])" value={draft.promotionSecondDate ?? p.promotionSecondDate} onChange={set('promotionSecondDate')} />
          </Field>
          <Field label="계획 제출 기한 (일)" htmlFor="p-promo-days" hint="1차 통보 후 며칠 안에">
            <Input id="p-promo-days" type="number" min={1} max={60} value={draft.promotionReplyDays ?? String(p.promotionReplyDays)} onChange={set('promotionReplyDays')} />
          </Field>
        </div>
      </fieldset>
      <div className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        연차 차감 종류: {p.deductTypes.map((t) => ({ ANNUAL: '연차', HALF_AM: '오전 반차', HALF_PM: '오후 반차' } as Record<string, string>)[t] ?? t).join(', ')} ·
        월차·연차 자동 부여 시작일 {p.accrualStart} · 자동 부여 제외 역할: {p.accrualExcludeRoles.join(', ') || '없음'}
      </div>
      <Button type="submit" disabled={save.isPending || Object.keys(draft).length === 0}>저장</Button>
    </form>
  );
}
