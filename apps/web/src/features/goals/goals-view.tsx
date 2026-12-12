'use client';
import { OBJECTIVE_LEVEL_LABELS, type ObjectiveLevel } from '@oogam/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Copy, Network, Pencil, Plus, Target } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { cn, formatDate } from '@/lib/utils';
import { CopyCycleDialog, CycleFormDialog, ObjectiveFormDialog } from './forms';
import { pct } from './goal-utils';
import type { Cycle, Objective, TreeNode } from './types';
import { CycleBadge, GoalProgress, LevelBadge, StatusBadge, VisibilityIcon } from './ui';

type Tab = 'company' | 'team' | 'mine' | 'tree';
const TAB_LEVEL: Record<Exclude<Tab, 'tree' | 'mine'>, ObjectiveLevel> = { company: 'COMPANY', team: 'TEAM' };

/** 진행 중 주기 → 계획 → 가장 최근 순으로 기본 주기 선택 */
function defaultCycle(cycles: Cycle[]): Cycle | undefined {
  return cycles.find((c) => c.status === 'ACTIVE') ?? cycles.find((c) => c.status === 'PLANNING') ?? cycles[0];
}

export function GoalsView() {
  const me = useMe();
  const can = useCan();
  const admin = can('goals.manage');
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const tab = (['company', 'team', 'mine', 'tree'].includes(sp.get('tab') ?? '') ? sp.get('tab') : 'company') as Tab;
  const cycles = useQuery({ queryKey: ['goals', 'cycles'], queryFn: () => apiGet<Cycle[]>('/goals/cycles') });
  const cycle = useMemo(() => {
    const list = cycles.data ?? [];
    return list.find((c) => c.id === sp.get('cycle')) ?? defaultCycle(list);
  }, [cycles.data, sp]);
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(sp.toString());
    next.set(k, v);
    router.replace(`${pathname}?${next.toString()}`);
  };
  const [cycleDialog, setCycleDialog] = useState<'new' | 'edit' | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  if (cycles.error) return <ErrorState error={cycles.error} />;
  if (!cycles.data) return <LoadingRows />;
  if (!cycle) {
    return (
      <>
        <EmptyState
          icon={Target}
          title="아직 목표 주기가 없습니다"
          description={admin ? '분기나 반기 단위로 주기를 만들고 회사 목표부터 세워 보세요.' : '목표 관리자가 주기를 만들면 여기에 목표를 세울 수 있습니다.'}
          action={admin ? <Button onClick={() => setCycleDialog('new')}><Plus />새 주기</Button> : undefined}
        />
        <CycleFormDialog open={cycleDialog !== null} onOpenChange={(o) => !o && setCycleDialog(null)} />
      </>
    );
  }
  const closed = cycle.status === 'CLOSED';
  const defaultLevel: ObjectiveLevel = tab === 'company' && admin ? 'COMPANY' : tab === 'team' && (admin || ['MANAGER'].includes(me.role.key)) ? 'TEAM' : 'PERSONAL';

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="cycle-switch" className="text-sm text-muted-foreground">주기</label>
          <NativeSelect id="cycle-switch" className="w-auto min-w-40" value={cycle.id} onChange={(e) => setParam('cycle', e.target.value)}>
            {cycles.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
          <CycleBadge status={cycle.status} />
          <span className="text-xs text-muted-foreground">{formatDate(cycle.startDate)} ~ {formatDate(cycle.endDate)}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {admin && <Button size="sm" variant="outline" onClick={() => setCycleDialog('edit')}><Pencil />주기 설정</Button>}
          {admin && <Button size="sm" variant="outline" onClick={() => setCycleDialog('new')}><Plus />새 주기</Button>}
          {closed && <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)}><Copy />다음 분기로 복사</Button>}
          {!closed && me.role.key !== 'GUEST' && <Button size="sm" onClick={() => setCreateOpen(true)}><Plus />목표 추가</Button>}
        </div>
      </div>
      {closed && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">마감된 주기입니다. 목표와 핵심 결과는 읽기 전용이며, 미완료 목표는 「다음 분기로 복사」로 이어 갈 수 있습니다.</p>}

      <Tabs value={tab} onValueChange={(v) => setParam('tab', v)}>
        <TabsList aria-label="목표 보기">
          <TabsTrigger value="company" noPanel>회사</TabsTrigger>
          <TabsTrigger value="team" noPanel>팀</TabsTrigger>
          <TabsTrigger value="mine" noPanel>내 목표</TabsTrigger>
          <TabsTrigger value="tree" noPanel><Network />정렬 트리</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'tree' ? <AlignmentTree cycleId={cycle.id} /> : <ObjectiveList cycleId={cycle.id} tab={tab} />}

      <CycleFormDialog open={cycleDialog !== null} onOpenChange={(o) => !o && setCycleDialog(null)} cycle={cycleDialog === 'edit' ? cycle : null} />
      <CopyCycleDialog open={copyOpen} onOpenChange={setCopyOpen} source={cycle} cycles={cycles.data} />
      <ObjectiveFormDialog
        open={createOpen} onOpenChange={setCreateOpen} cycleId={cycle.id} defaultLevel={defaultLevel}
        onSaved={(o) => router.push(`/admin/goals/${o.id}`)}
      />
    </div>
  );
}

function ObjectiveList({ cycleId, tab }: { cycleId: string; tab: Exclude<Tab, 'tree'> }) {
  const query = tab === 'mine' ? { cycleId, mine: 'true' } : { cycleId, level: TAB_LEVEL[tab] };
  const q = useQuery({ queryKey: ['goals', 'objectives', query], queryFn: () => apiGet<Objective[]>('/goals/objectives', query) });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  if (!q.data.length) {
    const label = tab === 'mine' ? '내가 담당하는' : `${OBJECTIVE_LEVEL_LABELS[TAB_LEVEL[tab]]}`;
    return <EmptyState icon={Target} title={`${label} 목표가 없습니다`} description="「목표 추가」로 목표와 핵심 결과를 세워 보세요." />;
  }
  // 팀 탭은 부서별로 묶는다
  const groups: [string, Objective[]][] = tab === 'team'
    ? Object.entries(q.data.reduce<Record<string, Objective[]>>((acc, o) => {
        (acc[o.departmentName ?? '부서 없음'] ??= []).push(o);
        return acc;
      }, {}))
    : [['', q.data]];
  return (
    <div className="space-y-6">
      {groups.map(([name, list]) => (
        <section key={name || 'all'} className="space-y-2" aria-label={name || undefined}>
          {name && <h2 className="text-sm font-semibold text-muted-foreground">{name}</h2>}
          <ul className="grid gap-3 lg:grid-cols-2">
            {list.map((o) => <li key={o.id}><ObjectiveCard o={o} /></li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ObjectiveCard({ o }: { o: Objective }) {
  const due = o.keyResults.filter((k) => k.needsCheckIn && k.canEdit).length;
  return (
    <Link href={`/admin/goals/${o.id}`} className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20">
      <Card className="h-full p-4 transition-colors hover:border-foreground/30">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <LevelBadge level={o.level} />
              <StatusBadge status={o.status} manual={o.statusManual} />
              <VisibilityIcon visibility={o.visibility} />
            </div>
            <h3 className="truncate font-medium">{o.title}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {o.ownerName ?? '-'}{o.departmentName ? ` · ${o.departmentName}` : ''}{o.parentTitle ? ` · ↑ ${o.parentTitle}` : ''}
            </p>
          </div>
          <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" />
        </div>
        <GoalProgress className="mt-3" value={o.progress} status={o.status} label={`${o.title} 진행률`} />
        <ul className="mt-3 space-y-1.5">
          {o.keyResults.slice(0, 4).map((k) => (
            <li key={k.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{k.title}</span>
              <span className="tabular-nums">{pct(k.progress)}</span>
            </li>
          ))}
          {o.keyResults.length === 0 && <li className="text-xs text-muted-foreground">핵심 결과가 아직 없습니다.</li>}
          {o.keyResults.length > 4 && <li className="text-xs text-muted-foreground">외 {o.keyResults.length - 4}개</li>}
        </ul>
        {due > 0 && <p className="mt-2 text-xs font-medium text-warning">체크인이 필요한 핵심 결과 {due}개</p>}
      </Card>
    </Link>
  );
}

function AlignmentTree({ cycleId }: { cycleId: string }) {
  const q = useQuery({ queryKey: ['goals', 'tree', cycleId], queryFn: () => apiGet<TreeNode[]>('/goals/tree', { cycleId }) });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  if (!q.data.length) return <EmptyState icon={Network} title="정렬할 목표가 없습니다" />;
  return (
    <Card className="p-3">
      <p className="mb-2 px-2 text-xs text-muted-foreground">회사 → 팀 → 개인 목표. 오른쪽 숫자는 자기 핵심 결과 진행률, 「하위」는 정렬된 하위 목표 평균(표시 전용)입니다.</p>
      <ul role="tree" aria-label="목표 정렬 트리">
        {q.data.map((n) => <TreeItem key={n.id} node={n} depth={0} />)}
      </ul>
    </Card>
  );
}

function TreeItem({ node, depth }: { node: TreeNode; depth: number }) {
  return (
    <li role="treeitem" aria-expanded={node.children.length ? true : undefined} aria-selected={false}>
      <Link href={`/admin/goals/${node.id}`} className={cn('grid grid-cols-[1fr_auto] items-center gap-3 rounded-md py-2 pr-2 hover:bg-muted/60 sm:grid-cols-[1fr_200px]')} style={{ paddingLeft: `${8 + depth * 20}px` }}>
        <span className="flex min-w-0 items-center gap-2">
          {depth > 0 && <span className="text-muted-foreground" aria-hidden>└</span>}
          <LevelBadge level={node.level} />
          <span className="truncate text-sm">{node.title}</span>
          <span className="hidden truncate text-xs text-muted-foreground sm:inline">{node.ownerName}</span>
        </span>
        <span className="space-y-0.5">
          <GoalProgress value={node.keyResultCount ? node.progress : node.effectiveProgress} status={node.status} thin label={`${node.title} 진행률`} />
          {node.rollup !== null && <span className="block text-right text-[11px] text-muted-foreground">하위 {pct(node.rollup)}</span>}
        </span>
      </Link>
      {node.children.length > 0 && (
        <ul role="group">
          {node.children.map((c) => <TreeItem key={c.id} node={c} depth={depth + 1} />)}
        </ul>
      )}
    </li>
  );
}
