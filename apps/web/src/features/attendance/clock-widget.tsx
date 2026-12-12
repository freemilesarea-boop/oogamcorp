'use client';
import { ChevronRight, Clock, LogIn, LogOut } from 'lucide-react';
import Link from 'next/link';
import { visibleNav } from '@/components/admin/nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { useCan } from '@/lib/auth';
import { isBackoffice, isCmsSite, isWorkspace } from '@/lib/site-mode';
import { cn } from '@/lib/utils';
import { useAttendanceToday, useClockMutation, useNow } from './clock-card';
import { clockStatus } from './clock-status';
import { dur, hm } from './common';

/** 이 배포에서 출퇴근 메뉴가 열려 있는지 (사이드바 '출퇴근' 메뉴와 같은 규칙) */
const attendanceEnabled = () => visibleNav(isCmsSite, isWorkspace, isBackoffice).some((n) => n.href === '/admin/attendance');

/** 홈 대시보드의 간단한 출퇴근 위젯: 오늘 상태 + 출근하기/퇴근하기 버튼 하나 */
export function ClockWidget({ className }: { className?: string }) {
  const can = useCan();
  if (!attendanceEnabled() || !can('attendance.use')) return null;
  return <ClockWidgetInner className={className} />;
}

function ClockWidgetInner({ className }: { className?: string }) {
  const now = useNow();
  const today = useAttendanceToday();
  const act = useClockMutation();

  if (today.error) return null;
  if (!today.data) return <Skeleton className={cn('h-[76px]', className)} />;
  const t = today.data;
  const s = clockStatus(t, now);

  const status =
    s.kind === 'before' ? '출근 전'
      : s.kind === 'working' ? `근무 중 · ${hm(s.since)}부터`
        : s.kind === 'open-yesterday' ? `어제 ${hm(s.since)} 출근 · 퇴근 미기록`
          : `퇴근 ${hm(s.outAt, t.date)}`;
  const detail =
    s.kind === 'before' ? `출근 가능 ${t.policy.earliestStart}~${t.policy.latestStart}`
      : s.kind === 'working' ? `${dur(s.minutes)} 경과`
        : s.kind === 'open-yesterday' ? '지금 퇴근하면 어제 근무로 기록됩니다'
          : `출근 ${hm(s.inAt)} · 근무 ${dur(s.minutes)}`;

  return (
    <section aria-label="오늘 출퇴근" data-testid="clock-widget" className={cn('flex items-center gap-3 rounded-xl border border-border bg-card p-3 sm:p-4', className)}>
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', s.kind === 'working' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-muted text-muted-foreground')} aria-hidden>
        <Clock className="size-5" />
      </span>
      <Link href="/admin/attendance" className="group min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
          <span data-testid="clock-status">{status}</span>
          {t.leave && <Badge variant="info">{t.leave.label}</Badge>}
          {t.metrics.late && <Badge variant="warning">지각</Badge>}
          {!t.metrics.workday && s.kind === 'before' && <Badge variant="muted">휴무일</Badge>}
        </p>
        <p className="mt-0.5 flex items-center truncate text-xs text-muted-foreground">
          <span className="truncate">{detail}</span>
          <ChevronRight className="ml-0.5 size-3.5 shrink-0 opacity-60 group-hover:opacity-100" aria-hidden />
          <span className="sr-only">출퇴근 기록 보기</span>
        </p>
      </Link>
      {s.action === 'in' && (
        <Button onClick={() => act.mutate('in')} loading={act.isPending} className="shrink-0">
          <LogIn /> 출근하기
        </Button>
      )}
      {s.action === 'out' && (
        <Button onClick={() => act.mutate('out')} loading={act.isPending} variant={s.kind === 'open-yesterday' ? 'outline' : 'default'} className="shrink-0">
          <LogOut /> 퇴근하기
        </Button>
      )}
    </section>
  );
}
