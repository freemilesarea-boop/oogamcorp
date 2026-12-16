'use client';
import { CHANGE_OUTCOME_LABELS, formatPct, type MetricChange } from '@oogam/shared';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { OutcomeCounts, WorkReportBase } from './types';

/** 지난 기간 대비 변화: ▲ +25% 좋아짐 / ▼ -10% 나빠짐 */
export function ChangeBadge({ change, className }: { change: MetricChange; className?: string }) {
  if (change.outcome === 'none') return <span className={cn('text-xs text-muted-foreground', className)}>비교 없음</span>;
  const Icon = change.pct === 0 ? Minus : (change.pct ?? 0) > 0 ? TrendingUp : TrendingDown;
  const variant = change.outcome === 'improved' ? 'success' : change.outcome === 'worse' ? 'danger' : 'muted';
  return (
    <Badge variant={variant} className={cn('text-xs', className)} data-outcome={change.outcome}>
      <Icon className="size-3" aria-hidden />
      {formatPct(change.pct)} {CHANGE_OUTCOME_LABELS[change.outcome]}
      {change.source === 'manual' ? <span className="opacity-70">(직접 입력)</span> : null}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: WorkReportBase['status'] }) {
  return status === 'SUBMITTED' ? <Badge variant="info">제출됨</Badge> : <Badge variant="muted">작성 중</Badge>;
}

export function OutcomeSummary({ counts }: { counts: OutcomeCounts }) {
  if (!counts.itemCount) return <span className="text-xs text-muted-foreground">업무 항목 없음</span>;
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>업무 {counts.itemCount}건</span>
      {counts.improved ? <span className="font-medium text-green-700 dark:text-green-400">▲ 좋아짐 {counts.improved}</span> : null}
      {counts.worse ? <span className="font-medium text-red-700 dark:text-red-400">▼ 나빠짐 {counts.worse}</span> : null}
      {counts.same ? <span>변화 없음 {counts.same}</span> : null}
    </span>
  );
}

/** "1,234.5" · "12" — 입력칸 표시용 */
export function numText(v: number | null | undefined): string {
  return v === null || v === undefined ? '' : String(v);
}

/** 입력칸 문자열 → 숫자 (쉼표·공백·% 허용, 비우면 null, 잘못되면 NaN) */
export function parseNum(s: string): number | null {
  const t = s.replace(/[,\s%]/g, '');
  if (!t) return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN;
}

export function fmtNum(v: number | null, unit?: string | null): string {
  if (v === null) return '—';
  return `${v.toLocaleString('ko-KR', { maximumFractionDigits: 4 })}${unit ? ` ${unit}` : ''}`;
}
