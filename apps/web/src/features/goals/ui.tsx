'use client';
import {
  GOAL_CYCLE_STATUS_LABELS, OBJECTIVE_LEVEL_LABELS, OBJECTIVE_STATUS_LABELS, OBJECTIVE_VISIBILITY_LABELS, toPercent,
  type GoalCycleStatus, type ObjectiveLevel, type ObjectiveStatus, type ObjectiveVisibility,
} from '@oogam/shared';
import { Globe, Lock, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { CYCLE_TONE, STATUS_BAR, STATUS_TONE } from './goal-utils';

export function GoalProgress({ value, status, className, label = '진행률', thin }: { value: number; status?: ObjectiveStatus; className?: string; label?: string; thin?: boolean }) {
  const p = toPercent(value);
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className={cn('flex-1 overflow-hidden rounded-full bg-muted', thin ? 'h-1' : 'h-1.5')} role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={cn('h-full rounded-full transition-[width]', status ? STATUS_BAR[status] : 'bg-foreground')} style={{ width: `${p}%` }} />
      </div>
      <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{p}%</span>
    </div>
  );
}

export function StatusBadge({ status, manual }: { status: ObjectiveStatus; manual?: boolean }) {
  return <Badge variant={STATUS_TONE[status]} title={manual ? '직접 지정한 상태' : '진행률·자신감으로 자동 계산'}>{OBJECTIVE_STATUS_LABELS[status]}</Badge>;
}

export function LevelBadge({ level }: { level: ObjectiveLevel }) {
  return <Badge variant="outline">{OBJECTIVE_LEVEL_LABELS[level]}</Badge>;
}

export function CycleBadge({ status }: { status: GoalCycleStatus }) {
  return <Badge variant={CYCLE_TONE[status]}>{GOAL_CYCLE_STATUS_LABELS[status]}</Badge>;
}

export function VisibilityIcon({ visibility }: { visibility: ObjectiveVisibility }) {
  const Icon = visibility === 'PRIVATE' ? Lock : visibility === 'TEAM' ? Users : Globe;
  return <Icon className="size-3.5 text-muted-foreground" aria-label={OBJECTIVE_VISIBILITY_LABELS[visibility]} />;
}
