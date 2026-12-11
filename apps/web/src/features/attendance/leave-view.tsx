'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, apiPost } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { days, dow, kstYmd, LEAVE_TYPE_LABELS, LEAVE_TYPES, StatusBadge, type Balance, type LeaveRequest, type Member } from './common';

type Tab = 'mine' | 'approvals' | 'all' | 'balances';
const TAB_LABELS: Record<Tab, string> = { mine: '내 휴가', approvals: '휴가 승인', all: '팀 휴가', balances: '연차 현황' };
const thisYear = () => Number(kstYmd().slice(0, 4));

export function LeaveView() {
  const can = useCan();
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const manager = can('attendance.manage');
  const approvals = useQuery({ queryKey: ['leave', 'requests', 'approvals'], queryFn: () => apiGet<LeaveRequest[]>('/attendance/leave/requests', { view: 'approvals' }) });
  const team = useQuery({ queryKey: ['leave', 'overview', thisYear()], queryFn: () => apiGet<{ rows: { member: Member; balance: Balance }[] }>('/attendance/leave/overview', { year: thisYear() }) });
  const hasTeam = manager || (team.data?.rows.length ?? 0) > 1;
  const tabs: Tab[] = ['mine', ...(hasTeam || approvals.data?.length ? (['approvals'] as Tab[]) : []), ...(hasTeam ? (['all', 'balances'] as Tab[]) : [])];
  const raw = (sp.get('tab') as Tab) || 'mine';
  const tab: Tab = tabs.includes(raw) ? raw : 'mine';
  const setTab = (t: string) => {
    const p = new URLSearchParams(sp.toString());
    if (t === 'mine') p.delete('tab'); else p.set('tab', t);
    router.replace(`${pathname}${p.toString() ? `?${p}` : ''}`, { scroll: false });
  };
  return (
    <>
      {tabs.length > 1 && (
        <Tabs value={tab} onValueChange={setTab} className="mb-4">
          <TabsList>
            {tabs.map((t) => (
              <TabsTrigger noPanel key={t} value={t}>
                {TAB_LABELS[t]}
                {t === 'approvals' && !!approvals.data?.length && <span className="rounded-full bg-foreground px-1.5 text-[10px] text-background tabular-nums">{approvals.data.length}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {tab === 'mine' && <MyLeave />}
      {tab === 'approvals' && <RequestList view="approvals" />}
      {tab === 'all' && <RequestList view="all" />}
      {tab === 'balances' && <Balances />}
    </>
  );
}

function BalanceTiles({ b }: { b: Balance }) {
  const tiles: [string, string, string?][] = [
    ['사용 가능', days(b.available), b.pending ? `대기 ${days(b.pending)} 제외` : undefined],
    ['잔여', days(b.remaining)],
    ['부여', days(b.granted), b.adjusted ? `조정 ${b.adjusted > 0 ? '+' : ''}${days(b.adjusted)}` : undefined],
    ['사용', days(b.used)],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map(([label, value, sub], i) => (
        <div key={label} className={cn('rounded-lg border border-border px-4 py-3', i === 0 && 'bg-muted/50')}>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className={cn('font-semibold tabular-nums', i === 0 ? 'text-2xl' : 'text-lg')}>{value}</p>
          {sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}
        </div>
      ))}
    </div>
  );
}

function MyLeave() {
  const [year, setYear] = useState(thisYear());
  const [creating, setCreating] = useState(false);
  const qc = useQueryClient();
  const balance = useQuery({ queryKey: ['leave', 'balance', 'me', year], queryFn: () => apiGet<Balance>('/attendance/leave/balance', { year }) });
  const list = useQuery({ queryKey: ['leave', 'requests', 'mine', year], queryFn: () => apiGet<LeaveRequest[]>('/attendance/leave/requests', { year }) });
  const ledger = useQuery({ queryKey: ['leave', 'ledger', 'me', year], queryFn: () => apiGet<{ id: string; kind: string; days: number; note: string | null; createdAt: string; createdBy: string | null; auto: boolean }[]>('/attendance/leave/ledger', { year }) });
  const cancel = useMutation({
    mutationFn: (id: string) => apiPost(`/attendance/leave/requests/${id}/cancel`, {}),
    onSuccess: () => { toast.success('휴가를 취소했습니다.'); qc.invalidateQueries({ queryKey: ['leave'] }); qc.invalidateQueries({ queryKey: ['attendance'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const today = kstYmd();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label="연도" value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-28">
          {[thisYear() - 1, thisYear(), thisYear() + 1].map((y) => <option key={y} value={y}>{y}년</option>)}
        </NativeSelect>
        <span className="text-xs text-muted-foreground">회계연도(1월 1일~12월 31일) 기준</span>
        <Button className="ml-auto" onClick={() => setCreating(true)}><Plus /> 휴가 신청</Button>
      </div>
      {balance.error ? <ErrorState error={balance.error} /> : balance.data ? <BalanceTiles b={balance.data} /> : <LoadingRows rows={1} />}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">신청 내역</h2>
        {list.error ? <ErrorState error={list.error} /> : !list.data ? <LoadingRows /> : list.data.length === 0 ? <EmptyState title={`${year}년 휴가 신청이 없습니다.`} /> : (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {list.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <span className="font-medium">{r.typeLabel}</span>
                <span className="tabular-nums">{r.startDate === r.endDate ? `${r.startDate} (${dow(r.startDate)})` : `${r.startDate} ~ ${r.endDate}`}</span>
                <span className="text-muted-foreground tabular-nums">{days(r.days)}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.reason}</span>
                {r.decisionNote && <span className="text-xs text-muted-foreground">“{r.decisionNote}”</span>}
                <StatusBadge status={r.status} />
                {(r.status === 'PENDING' || (r.status === 'APPROVED' && r.startDate > today)) && (
                  <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => window.confirm('이 휴가를 취소할까요?') && cancel.mutate(r.id)}>취소</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {!!ledger.data?.length && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">연차 내역</h2>
          <Ledger rows={ledger.data} />
        </section>
      )}
      {creating && <LeaveRequestDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { GRANT: '부여', USE: '사용', RESTORE: '복구', ADJUST: '조정' };
function Ledger({ rows }: { rows: { id: string; kind: string; days: number; note: string | null; createdAt: string; createdBy: string | null; auto: boolean }[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <THead><TR><TH>날짜</TH><TH>구분</TH><TH>일수</TH><TH>내용</TH><TH>처리</TH></TR></THead>
        <TBody>
          {rows.map((l) => (
            <TR key={l.id}>
              <TD className="tabular-nums">{kstYmd(new Date(l.createdAt))}</TD>
              <TD>{KIND_LABEL[l.kind] ?? l.kind}</TD>
              <TD className={cn('tabular-nums', l.days < 0 && 'text-red-700 dark:text-red-400')}>{l.days > 0 ? '+' : ''}{l.days}</TD>
              <TD className="text-muted-foreground">{l.note}</TD>
              <TD className="text-xs text-muted-foreground">{l.auto ? '자동' : l.createdBy ?? '-'}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

function LeaveRequestDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState('ANNUAL');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const half = type === 'HALF_AM' || type === 'HALF_PM';
  const save = useMutation({
    mutationFn: () => apiPost<LeaveRequest>('/attendance/leave/requests', { type, startDate: start, endDate: half ? start : end || start, reason: reason || undefined }),
    onSuccess: (r) => {
      toast.success(r.status === 'APPROVED' ? `휴가가 확정됐습니다 (${days(r.days)}).` : `휴가를 신청했습니다 (${days(r.days)}). 승인되면 알림이 와요.`);
      qc.invalidateQueries({ queryKey: ['leave'] });
      qc.invalidateQueries({ queryKey: ['attendance'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>휴가 신청</DialogTitle>
          <DialogDescription>주말과 휴무일은 일수에서 빠집니다. 승인되면 캘린더에 자동으로 표시돼요.</DialogDescription>
        </DialogHeader>
        <form id="leave" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="종류" htmlFor="lv-type">
            <NativeSelect id="lv-type" value={type} onChange={(e) => setType(e.target.value)}>
              {LEAVE_TYPES.map((t) => <option key={t} value={t}>{LEAVE_TYPE_LABELS[t]}{['ANNUAL', 'HALF_AM', 'HALF_PM'].includes(t) ? ' (연차 차감)' : ''}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={half ? '날짜' : '시작일'} htmlFor="lv-start"><Input id="lv-start" type="date" required value={start} onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} /></Field>
            {!half && <Field label="종료일" htmlFor="lv-end"><Input id="lv-end" type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>}
          </div>
          <Field label="사유 (선택)" htmlFor="lv-reason"><Textarea id="lv-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>닫기</Button>
          <Button type="submit" form="leave" disabled={save.isPending || !start}>신청</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RequestList({ view }: { view: 'approvals' | 'all' }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState(view === 'all' ? 'all' : 'PENDING');
  const [year, setYear] = useState(thisYear());
  const list = useQuery({
    queryKey: ['leave', 'requests', view, status, year],
    queryFn: () => apiGet<LeaveRequest[]>('/attendance/leave/requests', view === 'approvals' ? { view } : { view, status, year }),
  });
  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: 'APPROVE' | 'REJECT'; note?: string }) => apiPost(`/attendance/leave/requests/${id}/decide`, { decision, note }),
    onSuccess: (_d, v) => { toast.success(v.decision === 'APPROVE' ? '승인했습니다. 캘린더에 표시됩니다.' : '반려했습니다.'); qc.invalidateQueries({ queryKey: ['leave'] }); },
    onError: (e: Error) => { toast.error(e.message); qc.invalidateQueries({ queryKey: ['leave'] }); },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => apiPost(`/attendance/leave/requests/${id}/cancel`, {}),
    onSuccess: () => { toast.success('휴가를 취소하고 연차를 되돌렸습니다.'); qc.invalidateQueries({ queryKey: ['leave'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-3">
      {view === 'all' && (
        <div className="flex flex-wrap gap-2">
          <NativeSelect aria-label="연도" value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-28">
            {[thisYear() - 1, thisYear(), thisYear() + 1].map((y) => <option key={y} value={y}>{y}년</option>)}
          </NativeSelect>
          <NativeSelect aria-label="상태" value={status} onChange={(e) => setStatus(e.target.value)} className="w-28">
            <option value="all">전체 상태</option>
            <option value="PENDING">대기</option>
            <option value="APPROVED">승인</option>
            <option value="REJECTED">반려</option>
            <option value="CANCELLED">취소</option>
          </NativeSelect>
        </div>
      )}
      {list.error ? <ErrorState error={list.error} /> : !list.data ? <LoadingRows /> : list.data.length === 0 ? (
        <EmptyState title={view === 'approvals' ? '처리할 휴가 신청이 없습니다.' : '휴가 신청이 없습니다.'} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {list.data.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p>
                  <span className="font-medium">{r.userName}</span> · {r.typeLabel} ·{' '}
                  <span className="tabular-nums">{r.startDate === r.endDate ? `${r.startDate} (${dow(r.startDate)})` : `${r.startDate} ~ ${r.endDate}`}</span>{' '}
                  <span className="text-muted-foreground">({days(r.days)})</span>
                </p>
                {r.reason && <p className="text-muted-foreground">사유: {r.reason}</p>}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={r.status} />
                {r.status === 'PENDING' && r.canDecide && (
                  <>
                    <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'APPROVE' })}>승인</Button>
                    <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => {
                      const note = window.prompt('반려 사유 (선택)') ?? undefined;
                      decide.mutate({ id: r.id, decision: 'REJECT', note: note || undefined });
                    }}>반려</Button>
                  </>
                )}
                {r.status === 'APPROVED' && r.canDecide && view === 'all' && (
                  <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => window.confirm(`${r.userName}님의 휴가를 취소하고 연차를 되돌릴까요?`) && cancel.mutate(r.id)}>취소</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Balances() {
  const can = useCan();
  const me = useMe();
  const [year, setYear] = useState(thisYear());
  const [edit, setEdit] = useState<{ member: Member; balance: Balance } | null>(null);
  const data = useQuery({ queryKey: ['leave', 'overview', year], queryFn: () => apiGet<{ rows: { member: Member; balance: Balance }[] }>('/attendance/leave/overview', { year }) });
  return (
    <div className="space-y-3">
      <NativeSelect aria-label="연도" value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-28">
        {[thisYear() - 1, thisYear(), thisYear() + 1].map((y) => <option key={y} value={y}>{y}년</option>)}
      </NativeSelect>
      {data.error ? <ErrorState error={data.error} /> : !data.data ? <LoadingRows /> : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <THead><TR><TH>이름</TH><TH>입사일</TH><TH>부여</TH><TH>조정</TH><TH>사용</TH><TH>잔여</TH><TH>대기</TH>{can('attendance.manage') && <TH className="w-20" />}</TR></THead>
            <TBody>
              {data.data.rows.map(({ member: m, balance: b }) => (
                <TR key={m.userId}>
                  <TD><span className="font-medium">{m.name}</span><div className="text-xs text-muted-foreground">{[m.department, m.title].filter(Boolean).join(' · ')}</div></TD>
                  <TD className="tabular-nums text-muted-foreground">{m.hireDate ?? '미입력'}</TD>
                  <TD className="tabular-nums">{b.granted}</TD>
                  <TD className="tabular-nums">{b.adjusted > 0 ? '+' : ''}{b.adjusted}</TD>
                  <TD className="tabular-nums">{b.used}</TD>
                  <TD className="font-semibold tabular-nums">{b.remaining}</TD>
                  <TD className="tabular-nums">{b.pending || ''}</TD>
                  {can('attendance.manage') && (
                    <TD>{(m.userId !== me.user.id || me.role.key === 'OWNER') && <Button size="sm" variant="ghost" onClick={() => setEdit({ member: m, balance: b })}>조정</Button>}</TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        월차: 입사 후 1년 동안 매달 입사일에 1일씩(최대 11일). 연차: 매년 1월 1일 부여 — 입사 다음 해는 근무 일수 비례, 그 뒤 15일(2년마다 1일 가산, 최대 25일). 입사일을 정확히 넣어야 자동 부여가 맞습니다.
      </p>
      {edit && <AdjustDialog year={year} target={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function AdjustDialog({ year, target, onClose }: { year: number; target: { member: Member; balance: Balance }; onClose: () => void }) {
  const qc = useQueryClient();
  const [remaining, setRemaining] = useState(String(target.balance.remaining));
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => apiPost<Balance>('/attendance/leave/set-balance', { userId: target.member.userId, year, remaining: Number(remaining), note }),
    onSuccess: () => { toast.success('연차를 조정했습니다.'); qc.invalidateQueries({ queryKey: ['leave'] }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{target.member.name} · {year}년 연차 조정</DialogTitle>
          <DialogDescription>남은 연차를 원하는 값으로 맞춥니다. 차이만큼 ‘조정’ 기록이 남고 감사 로그에도 기록돼요.</DialogDescription>
        </DialogHeader>
        <form id="adj" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="남은 연차 (0.5일 단위)" htmlFor="adj-rem"><Input id="adj-rem" type="number" min={0} max={60} step={0.5} required value={remaining} onChange={(e) => setRemaining(e.target.value)} /></Field>
          <Field label="사유" htmlFor="adj-note"><Input id="adj-note" required minLength={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 시스템 도입 전 사용분 반영" /></Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>닫기</Button>
          <Button type="submit" form="adj" disabled={save.isPending || note.trim().length < 2}>저장</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
