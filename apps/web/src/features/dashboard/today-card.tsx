'use client';
import { AlarmClock, CalendarDays, CheckSquare, ChevronDown, Clock, Palmtree, Stamp, UserCheck, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { buildTodayItems, clockSummary, type TodayItemKind } from './today';
import type { DashboardToday } from './types';

const KIND: Record<TodayItemKind, { icon: LucideIcon; tone: string }> = {
  overdue: { icon: AlarmClock, tone: 'text-danger' },
  event: { icon: CalendarDays, tone: 'text-accent' },
  due: { icon: CheckSquare, tone: 'text-foreground' },
  approval: { icon: Stamp, tone: 'text-warning' },
  attendance: { icon: UserCheck, tone: 'text-warning' },
  leave: { icon: Palmtree, tone: 'text-muted-foreground' },
};

const COLLAPSED = 7;

function Chip({ label, value, href, danger }: { label: string; value: number; href: string; danger?: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs transition-colors hover:bg-muted/60',
        value === 0 && 'text-muted-foreground',
      )}
    >
      {label}
      <span className={cn('font-semibold tabular-nums', danger && value > 0 && 'text-danger')}>{value}</span>
    </Link>
  );
}

/**
 * 홈 상단 '오늘 할 일': 마감 지난 업무 → 오늘 일정 → 오늘 마감 → 결재·근태 승인 대기 를 한 목록으로.
 * 옆 칸(출퇴근 위젯 등)과 나란히 놓을 수 있도록 className 으로 너비를 받는다.
 */
export function TodayCard({ today, className, showClock = true }: { today: DashboardToday; className?: string; showClock?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const items = buildTodayItems(today);
  const visible = expanded ? items : items.slice(0, COLLAPSED);
  const t = today;

  return (
    <Card className={cn('flex flex-col', className)} aria-labelledby="today-card-title">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h2 id="today-card-title" className="text-[15px] font-semibold tracking-tight">오늘 할 일</h2>
          {showClock && t.clock && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="size-3.5" aria-hidden />
              <Link href="/admin/attendance" className="hover:text-foreground">{clockSummary(t.clock)}</Link>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="오늘 요약">
          <Chip label="마감 지남" value={t.tasks.overdueCount} href="/admin/my-tasks" danger />
          <Chip label="오늘 마감" value={t.tasks.dueTodayCount} href="/admin/my-tasks" />
          <Chip label="일정" value={t.events.length} href="/admin/calendar" />
          {t.approvals.count > 0 && <Chip label="결재" value={t.approvals.count} href="/admin/approvals" />}
          {!!t.attendance?.total && <Chip label="근태 승인" value={t.attendance.total} href="/admin/leave?tab=approvals" />}
          {!!t.reports?.mine && <Chip label="내 담당 리포트" value={t.reports.mine} href="/admin/reports?quick=mine" danger />}
          {!!t.reports?.unassigned && <Chip label="미배정 리포트" value={t.reports.unassigned} href="/admin/reports?quick=unassigned" />}
        </div>
      </div>

      {items.length === 0 ? (
        <p className="px-5 pb-6 pt-2 text-sm text-muted-foreground">오늘 처리할 일이 없습니다. 여유로운 하루 보내세요.</p>
      ) : (
        <ol className="px-2 pb-2">
          {visible.map((it, i) => {
            const k = KIND[it.kind];
            const Icon = k.icon;
            const last = i === visible.length - 1;
            return (
              <li key={it.key}>
                <Link href={it.href} className="group flex items-stretch gap-3 rounded-md px-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20">
                  <span className={cn('w-16 shrink-0 py-2.5 text-right text-xs tabular-nums sm:w-20', it.danger ? 'font-medium text-danger' : 'text-muted-foreground')}>{it.when}</span>
                  {/* 타임라인 선 + 점 */}
                  <span className="relative flex w-5 shrink-0 justify-center" aria-hidden>
                    <span className={cn('absolute inset-y-0 w-px bg-border', i === 0 && 'top-1/2', last && 'bottom-1/2')} />
                    <span className="relative mt-2.5 flex size-5 items-center justify-center rounded-full border border-border bg-card">
                      <Icon className={cn('size-3', k.tone)} strokeWidth={2} />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1 py-2">
                    <span className={cn('block truncate text-sm', it.danger && 'font-medium')}>{it.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{it.sub}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {items.length > COLLAPSED && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mx-5 mb-3 inline-flex items-center gap-1 self-start text-xs text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
        >
          <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden />
          {expanded ? '접기' : `${items.length - COLLAPSED}개 더 보기`}
        </button>
      )}
    </Card>
  );
}
