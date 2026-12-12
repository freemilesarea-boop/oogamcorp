'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogIn, LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { dur, hm, type Today } from './common';

export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** 오늘 출퇴근 상태 (근태 화면 카드와 홈 위젯이 같은 캐시를 쓴다) */
export function useAttendanceToday() {
  return useQuery({ queryKey: ['attendance', 'today'], queryFn: () => apiGet<Today>('/attendance/today'), refetchInterval: 5 * 60_000 });
}

/** 출근·퇴근 기록 (서버가 시각·IP 를 기록 — 별도 입력 없음) */
export function useClockMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: 'in' | 'out') => apiPost<Today>(`/attendance/clock-${kind}`, {}),
    onSuccess: (data, kind) => {
      qc.setQueryData(['attendance', 'today'], data);
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success(kind === 'in' ? `출근했습니다 (${hm(data.record?.clockInAt)})` : '퇴근했습니다. 수고하셨어요!');
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** 출근·퇴근 버튼 카드 (근태 화면에서 쓴다. 홈 대시보드는 간단한 ClockWidget) */
export function ClockCard({ compact = false }: { compact?: boolean }) {
  const now = useNow();
  const today = useAttendanceToday();
  const act = useClockMutation();

  if (today.isLoading || !today.data) return <Skeleton className={compact ? 'h-24' : 'h-40'} />;
  if (today.error) return null;
  const t = today.data;
  const rec = t.record;
  const open = t.openYesterday;
  const inAt = rec?.clockInAt;
  const outAt = rec?.clockOutAt;
  const canIn = !inAt;
  const canOut = !!inAt || !!open;
  const clock = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  const dateLabel = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' }).format(now);
  const liveMinutes = inAt && !outAt ? Math.max(0, Math.round((now.getTime() - new Date(inAt).getTime()) / 60_000)) : null;

  return (
    <div className={cn('rounded-xl border border-border bg-card p-4', !compact && 'sm:p-6')}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{dateLabel}</p>
          <p className={cn('font-semibold tabular-nums tracking-tight', compact ? 'text-2xl' : 'text-4xl')}>{clock}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            출근 가능 {t.policy.earliestStart}~{t.policy.latestStart} · 하루 {dur(t.policy.dailyMinutes)} (휴게 {dur(t.policy.breakMinutes)} 제외)
          </p>
        </div>
        <div className="flex gap-2">
          <Button size={compact ? 'default' : 'lg'} disabled={!canIn || act.isPending} onClick={() => act.mutate('in')} aria-label="출근하기">
            <LogIn /> 출근
          </Button>
          <Button size={compact ? 'default' : 'lg'} variant="outline" disabled={!canOut || act.isPending} onClick={() => act.mutate('out')} aria-label="퇴근하기">
            <LogOut /> {outAt ? '퇴근 다시' : '퇴근'}
          </Button>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">출근</dt>
          <dd className="font-medium tabular-nums">{hm(inAt)} {inAt && !rec?.clockInOffice && t.policy.officeIpsSet && <Badge variant="muted">외부</Badge>}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">퇴근</dt>
          <dd className="font-medium tabular-nums">{hm(outAt, t.date)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">근무</dt>
          <dd className="font-medium tabular-nums">{liveMinutes !== null ? `${dur(liveMinutes)} 경과` : dur(t.metrics.workMinutes)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">오늘</dt>
          <dd className="flex flex-wrap gap-1">
            {t.leave && <Badge variant="info">{t.leave.label}</Badge>}
            {t.metrics.late && <Badge variant="warning">지각</Badge>}
            {!t.metrics.workday && <Badge variant="muted">휴무일</Badge>}
            {!t.leave && !t.metrics.late && t.metrics.workday && <span className="text-muted-foreground">-</span>}
          </dd>
        </div>
      </dl>
      {open && !inAt && (
        <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          어제 {hm(open.clockInAt)}에 출근하고 퇴근을 아직 안 찍었어요. 지금 ‘퇴근’을 누르면 어제 근무로 기록됩니다.
        </p>
      )}
    </div>
  );
}
