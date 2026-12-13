'use client';
import { GOAL_METRIC_LABELS, OBJECTIVE_VISIBILITY_LABELS, TASK_STATUS_LABELS, type TaskStatus } from '@oogam/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Link2, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { formatDate, formatDateTime, timeAgo } from '@/lib/utils';
import type { SearchResponse } from '@/features/search/search-utils';
import { CheckInForm, KeyResultFormDialog, ObjectiveFormDialog, useInvalidateGoals } from './forms';
import { confidenceTone, krValueLabel, pct, sparklineData } from './goal-utils';
import type { KeyResult, ObjectiveDetail } from './types';
import { GoalProgress, LevelBadge, StatusBadge, VisibilityIcon } from './ui';

const onErr = (e: unknown) => toast.error((e as Error).message);

export function ObjectiveDetailView({ id }: { id: string }) {
  const router = useRouter();
  const invalidate = useInvalidateGoals();
  const q = useQuery({ queryKey: ['goals', 'objective', id], queryFn: () => apiGet<ObjectiveDetail>(`/goals/objectives/${id}`) });
  const [editOpen, setEditOpen] = useState(false);
  const [krDialog, setKrDialog] = useState<{ kr: KeyResult | null } | null>(null);
  const [childOpen, setChildOpen] = useState(false);
  const del = useMutation({
    mutationFn: () => apiDelete(`/goals/objectives/${id}`),
    onSuccess: () => { toast.success('목표를 삭제했습니다.'); invalidate(); router.push('/admin/goals'); },
    onError: onErr,
  });

  if (q.error) return <ErrorState error={q.error} />;
  const o = q.data;
  if (!o) return <LoadingRows />;
  const closed = o.cycle.status === 'CLOSED';

  return (
    <div className="space-y-6">
      <Link href={`/admin/goals?cycle=${o.cycleId}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />목표 목록</Link>
      <PageHeader
        title={o.title}
        description={o.description ?? undefined}
        actions={o.canEdit ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}><Pencil />수정</Button>
            <Button size="sm" variant="outline" onClick={() => { if (window.confirm('이 목표를 삭제할까요? 정렬된 하위 목표는 남습니다.')) del.mutate(); }}><Trash2 />삭제</Button>
          </>
        ) : undefined}
      />
      <Card className="grid gap-4 p-4 sm:grid-cols-[1fr_260px]">
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <LevelBadge level={o.level} />
            <StatusBadge status={o.status} manual={o.statusManual} />
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><VisibilityIcon visibility={o.visibility} />{OBJECTIVE_VISIBILITY_LABELS[o.visibility]}</span>
            {closed && <Badge variant="muted">마감된 주기 · 읽기 전용</Badge>}
          </div>
          <dl className="grid grid-cols-[80px_1fr] gap-y-1 text-[13px]">
            <dt className="text-muted-foreground">주기</dt><dd>{o.cycle.name}</dd>
            <dt className="text-muted-foreground">담당자</dt><dd>{o.ownerName ?? '-'}{o.departmentName ? ` · ${o.departmentName}` : ''}</dd>
            <dt className="text-muted-foreground">상위 목표</dt>
            <dd>{o.parentId && o.parentTitle ? <Link className="underline-offset-4 hover:underline" href={`/admin/goals/${o.parentId}`}>{o.parentTitle}</Link> : o.parentId ? '비공개 목표' : '없음'}</dd>
          </dl>
        </div>
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">진행률 (핵심 결과 가중 평균)</p>
          <p className="text-3xl font-semibold tabular-nums" data-testid="objective-progress">{pct(o.progress)}</p>
          <GoalProgress value={o.progress} status={o.status} label="목표 진행률" />
          {o.rollup !== null && <p className="text-xs text-muted-foreground">정렬된 하위 목표 평균 {pct(o.rollup)} (표시 전용)</p>}
        </div>
      </Card>

      <section className="space-y-3" aria-label="핵심 결과">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">핵심 결과</h2>
          {o.canEdit && <Button size="sm" onClick={() => setKrDialog({ kr: null })}><Plus />핵심 결과 추가</Button>}
        </div>
        {o.keyResults.length === 0 ? (
          <EmptyState title="핵심 결과가 없습니다" description="달성 여부를 숫자로 확인할 수 있는 핵심 결과를 2~5개 추가하세요." />
        ) : (
          <ul className="space-y-3">
            {o.keyResults.map((k) => <li key={k.id}><KeyResultCard kr={k} canEditObjective={o.canEdit} onEdit={() => setKrDialog({ kr: k })} /></li>)}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-label="정렬된 하위 목표">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">정렬된 하위 목표</h2>
          {!closed && o.level !== 'PERSONAL' && <Button size="sm" variant="outline" onClick={() => setChildOpen(true)}><Plus />하위 목표 추가</Button>}
        </div>
        {o.children.length === 0 ? <p className="text-sm text-muted-foreground">이 목표에 정렬된 하위 목표가 없습니다.</p> : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {o.children.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/goals/${c.id}`} className="grid grid-cols-[1fr_180px] items-center gap-3 px-3 py-2 hover:bg-muted/60">
                  <span className="flex min-w-0 items-center gap-2"><LevelBadge level={c.level} /><span className="truncate text-sm">{c.title}</span><span className="truncate text-xs text-muted-foreground">{c.ownerName}</span></span>
                  <GoalProgress value={c.progress} status={c.status} thin label={`${c.title} 진행률`} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ObjectiveFormDialog open={editOpen} onOpenChange={setEditOpen} cycleId={o.cycleId} objective={o} />
      <ObjectiveFormDialog
        open={childOpen} onOpenChange={setChildOpen} cycleId={o.cycleId} defaultLevel="PERSONAL" defaultParentId={o.id}
        onSaved={(n) => router.push(`/admin/goals/${n.id}`)}
      />
      {krDialog && (
        <KeyResultFormDialog open onOpenChange={(v) => !v && setKrDialog(null)} objectiveId={o.id} kr={krDialog.kr} canChangeOwner={o.canEdit} />
      )}
    </div>
  );
}

function KeyResultCard({ kr, canEditObjective, onEdit }: { kr: KeyResult; canEditObjective: boolean; onEdit: () => void }) {
  const invalidate = useInvalidateGoals();
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const data = sparklineData(kr.checkIns ?? []);
  const del = useMutation({ mutationFn: () => apiDelete(`/goals/key-results/${kr.id}`), onSuccess: () => { toast.success('핵심 결과를 삭제했습니다.'); invalidate(); }, onError: onErr });
  const unlink = useMutation({ mutationFn: (linkId: string) => apiDelete(`/goals/key-results/${kr.id}/links/${linkId}`), onSuccess: invalidate, onError: onErr });
  const confTone = confidenceTone(kr.lastConfidence);
  return (
    <Card className="p-4" data-testid="key-result">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="font-medium">{kr.title}</h3>
            <Badge variant="muted">{GOAL_METRIC_LABELS[kr.metricType]}</Badge>
            {kr.weight !== 1 && <Badge variant="outline">가중치 {kr.weight}</Badge>}
            {kr.needsCheckIn && <Badge variant="warning">체크인 필요</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">{krValueLabel(kr)}</p>
          <p className="text-xs text-muted-foreground">
            담당 {kr.ownerName ?? '-'}{kr.dueDate ? ` · 기한 ${formatDate(kr.dueDate)}` : ''}
            {kr.lastCheckInAt ? ` · 마지막 체크인 ${timeAgo(kr.lastCheckInAt)}` : ' · 체크인 기록 없음'}
            {kr.lastConfidence !== null && <> · 자신감 <Badge variant={confTone}>{kr.lastConfidence}/10</Badge></>}
          </p>
        </div>
        <div className="w-full shrink-0 sm:w-56">
          <GoalProgress value={kr.progress} label={`${kr.title} 진행률`} />
          <div className="mt-1 h-10" aria-label="진행률 추이">
            {data.length >= 2 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                  <YAxis domain={[0, 100]} hide />
                  <Tooltip formatter={(v) => [`${v}%`, '진행률']} labelFormatter={(_, p) => p?.[0]?.payload?.at ?? ''} contentStyle={{ fontSize: 12 }} />
                  <Line dataKey="value" stroke="currentColor" strokeWidth={1.5} dot={false} type="monotone" isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : <p className="pt-2 text-right text-[11px] text-muted-foreground">체크인 2회부터 추이 표시</p>}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {kr.canEdit && <Button size="sm" variant={checkInOpen ? 'secondary' : 'default'} onClick={() => setCheckInOpen((v) => !v)}>체크인</Button>}
        {kr.canEdit && <Button size="sm" variant="outline" onClick={() => setLinkOpen(true)}><Link2 />업무 연결</Button>}
        {kr.canEdit && <Button size="sm" variant="ghost" onClick={onEdit}><Pencil />수정</Button>}
        {canEditObjective && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm('이 핵심 결과를 삭제할까요?')) del.mutate(); }}><Trash2 />삭제</Button>}
      </div>
      {checkInOpen && <div className="mt-3"><CheckInForm kr={kr} onDone={() => setCheckInOpen(false)} /></div>}

      {(kr.links?.length ?? 0) > 0 && (
        <div className="mt-3 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">연결된 업무·프로젝트</p>
          <ul className="space-y-1">
            {kr.links!.map((l) => (
              <li key={l.id} className="flex items-center gap-2 text-sm">
                {l.hidden ? <span className="text-muted-foreground">볼 수 없는 {l.kind === 'TASK' ? '업무' : '프로젝트'}</span> : (
                  <Link className="truncate underline-offset-4 hover:underline" href={l.kind === 'TASK' ? (l.projectId ? `/admin/projects/${l.projectId}?task=${l.targetId}` : `/admin/my-tasks?task=${l.targetId}`) : `/admin/projects/${l.targetId}`}>{l.title}</Link>
                )}
                <Badge variant={l.kind === 'TASK' && l.status === 'DONE' ? 'success' : 'muted'}>
                  {l.kind === 'TASK' ? TASK_STATUS_LABELS[l.status as TaskStatus] ?? l.status : `업무 ${l.done ?? 0}/${l.total ?? 0}`}
                </Badge>
                {kr.canEdit && <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" aria-label="연결 해제" onClick={() => unlink.mutate(l.id)}><X className="size-3.5" /></button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(kr.checkIns?.length ?? 0) > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-muted-foreground"><MessageSquare className="mr-1 inline size-3.5" />체크인 기록 {kr.checkIns!.length}건</summary>
          <ol className="mt-2 space-y-2 border-l border-border pl-3">
            {kr.checkIns!.map((c) => (
              <li key={c.id} className="text-xs">
                <p><span className="font-medium">{c.authorName ?? '-'}</span> · {formatDateTime(c.createdAt)} · 값 {Number(c.value).toLocaleString('ko-KR')} · {pct(c.progress)} · 자신감 {c.confidence}/10</p>
                {c.comment && <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{c.comment}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
      <LinkDialog open={linkOpen} onOpenChange={setLinkOpen} krId={kr.id} />
    </Card>
  );
}

/** 업무·프로젝트 연결: 통합 검색(업무·프로젝트)으로 찾아서 연결 */
function LinkDialog({ open, onOpenChange, krId }: { open: boolean; onOpenChange: (o: boolean) => void; krId: string }) {
  const invalidate = useInvalidateGoals();
  const [term, setTerm] = useState('');
  const search = useQuery({
    queryKey: ['goals', 'link-search', term],
    queryFn: () => apiGet<SearchResponse>('/search', { q: term, types: 'tasks,projects', limit: 8 }),
    enabled: open && term.trim().length >= 2,
  });
  const add = useMutation({
    mutationFn: (body: { taskId?: string; projectId?: string }) => apiPost(`/goals/key-results/${krId}/links`, body),
    onSuccess: () => { toast.success('연결했습니다.'); invalidate(); },
    onError: onErr,
  });
  const items = search.data?.groups.flatMap((g) => g.items) ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>업무·프로젝트 연결</DialogTitle>
          <DialogDescription>「연결된 업무 완료율」 핵심 결과는 연결된 업무(프로젝트는 그 안의 모든 업무)의 완료 비율로 진행률이 계산됩니다.</DialogDescription>
        </DialogHeader>
        <Input autoFocus placeholder="업무·프로젝트 이름 (2자 이상)" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="업무·프로젝트 검색" />
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {items.map((h) => (
            <li key={`${h.type}:${h.id}`} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
              <Badge variant="muted">{h.type === 'tasks' ? '업무' : '프로젝트'}</Badge>
              <span className="min-w-0 flex-1 truncate text-sm">{h.title}</span>
              <Button size="sm" variant="outline" disabled={add.isPending} onClick={() => add.mutate(h.type === 'tasks' ? { taskId: h.id } : { projectId: h.id })}>연결</Button>
            </li>
          ))}
          {term.trim().length >= 2 && search.data && items.length === 0 && <li className="px-2 text-sm text-muted-foreground">검색 결과가 없습니다.</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
