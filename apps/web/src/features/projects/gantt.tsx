'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Link2, Repeat } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { dayIndex, dragDates, fromIndex, type DragMode, type DragState } from './gantt-utils';
import { describeRecurrence } from './recurrence';
import type { GanttData, Task } from './types';

const ROW_H = 36;
const GROUP_H = 28;
const ZOOM = { day: 32, week: 12 } as const;
type Zoom = keyof typeof ZOOM;

type RowInput = { kind: 'group'; key: string; label: string; due: string | null } | { kind: 'task'; key: string; task: Task };
type Row = RowInput & { y: number };

export function GanttView({ projectId, onOpen }: { projectId: string; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const key = ['projects', projectId, 'gantt'];
  const { data, error, isLoading } = useQuery({ queryKey: key, queryFn: () => apiGet<GanttData>(`/projects/${projectId}/gantt`) });
  const [zoom, setZoom] = useState<Zoom>('day');
  const [drag, setDrag] = useState<DragState | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null | undefined>(undefined); // undefined: 연결 모드 꺼짐
  const scroller = useRef<HTMLDivElement>(null);
  const dw = ZOOM[zoom];
  const canEdit = !!data && data.access !== 'view';

  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['task'] });
  };
  const patch = useMutation({
    mutationFn: ({ id, ...body }: { id: string; startDate: string | null; dueDate: string | null }) => apiPatch(`/tasks/${id}`, body),
    onMutate: ({ id, startDate, dueDate }) => {
      qc.setQueryData<GanttData>(key, (old) => old && { ...old, tasks: old.tasks.map((t) => (t.id === id ? { ...t, startDate, dueDate } : t)) });
    },
    onError: (e) => toast.error((e as Error).message),
    onSettled: refresh,
  });
  const link = useMutation({
    mutationFn: ({ taskId, dependsOnId }: { taskId: string; dependsOnId: string }) => apiPost(`/tasks/${taskId}/dependencies`, { dependsOnId }),
    onSuccess: () => toast.success('선행 업무를 연결했습니다.'),
    onError: (e) => toast.error((e as Error).message),
    onSettled: refresh,
  });
  const unlink = useMutation({
    mutationFn: ({ taskId, depId }: { taskId: string; depId: string }) => apiDelete(`/tasks/${taskId}/dependencies/${depId}`),
    onError: (e) => toast.error((e as Error).message),
    onSettled: refresh,
  });

  const today = dayIndex(format(new Date(), 'yyyy-MM-dd'));

  const layout = useMemo(() => {
    if (!data) return null;
    const dated = data.tasks.filter((t) => t.startDate || t.dueDate);
    const undated = data.tasks.filter((t) => !t.startDate && !t.dueDate);
    const idx = [
      today,
      ...dated.flatMap((t) => [t.startDate, t.dueDate]).filter((x): x is string => !!x).map(dayIndex),
      ...data.milestones.map((m) => m.dueDate).filter((x): x is string => !!x).map(dayIndex),
      ...[data.project.startDate, data.project.endDate].filter((x): x is string => !!x).map(dayIndex),
    ];
    let min = Math.min(...idx) - 3;
    // 주 시작(월요일)에 맞춤. 1970-01-01 은 목요일 → (i + 3) % 7 === 0 이 월요일
    min -= (((min + 3) % 7) + 7) % 7;
    const max = Math.max(...idx) + 10;
    const days = max - min + 1;

    const rows: Row[] = [];
    let y = 0;
    const push = (r: RowInput) => {
      rows.push({ ...r, y });
      y += r.kind === 'group' ? GROUP_H : ROW_H;
    };
    if (data.milestones.length) {
      for (const m of data.milestones) {
        push({ kind: 'group', key: `m:${m.id}`, label: m.name, due: m.dueDate });
        dated.filter((t) => t.milestoneId === m.id).forEach((task) => push({ kind: 'task', key: task.id, task }));
      }
      const rest = dated.filter((t) => !t.milestoneId || !data.milestones.some((m) => m.id === t.milestoneId));
      if (rest.length) {
        push({ kind: 'group', key: 'm:none', label: '마일스톤 없음', due: null });
        rest.forEach((task) => push({ kind: 'task', key: task.id, task }));
      }
    } else {
      dated.forEach((task) => push({ kind: 'task', key: task.id, task }));
    }
    return { min, days, rows, height: y, undated };
  }, [data, today]);

  // 처음 열 때 오늘 근처로 스크롤
  useEffect(() => {
    if (!layout || !scroller.current) return;
    scroller.current.scrollLeft = Math.max(0, (today - layout.min - 3) * dw);
  }, [layout?.min, dw]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorState error={error} />;
  if (isLoading || !data || !layout) return <LoadingRows />;
  const { min, days, rows, height, undated } = layout;
  const width = days * dw;
  const x = (i: number) => (i - min) * dw;

  /** 드래그 중이면 미리보기 날짜, 아니면 실제 날짜 */
  const datesOf = (t: Task) => (drag && drag.id === t.id ? dragDates(t, drag.mode, drag.delta) : { startDate: t.startDate, dueDate: t.dueDate });
  const geom = (t: Task) => {
    const d = datesOf(t);
    const s = d.startDate ? dayIndex(d.startDate) : null;
    const e = d.dueDate ? dayIndex(d.dueDate) : null;
    if (s !== null && e !== null) return { point: false, left: x(s), right: x(e) + dw, s, e };
    const p = (s ?? e)!;
    return { point: true, left: x(p) + dw / 2 - 7, right: x(p) + dw / 2 + 7, s: p, e: p };
  };
  const rowOf = new Map(rows.filter((r) => r.kind === 'task').map((r) => [r.key, r as Extract<Row, { kind: 'task' }>]));

  const onPointerDown = (e: React.PointerEvent, t: Task, mode: DragMode) => {
    if (linkFrom !== undefined) return;
    e.stopPropagation();
    if (!canEdit) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: t.id, mode, x0: e.clientX, delta: 0, pointerId: e.pointerId });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const delta = Math.round((e.clientX - drag.x0) / dw);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const onPointerUp = (e: React.PointerEvent, t: Task) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const moved = drag.delta !== 0;
    const next = dragDates(t, drag.mode, drag.delta);
    setDrag(null);
    if (moved) patch.mutate({ id: t.id, ...next });
    else if (drag.mode === 'move') onOpen(t.id);
  };
  const onBarClick = (t: Task) => {
    if (linkFrom === undefined) {
      if (!canEdit) onOpen(t.id);
      return;
    }
    if (linkFrom === null) return setLinkFrom(t.id);
    if (linkFrom === t.id) return setLinkFrom(null);
    link.mutate({ taskId: t.id, dependsOnId: linkFrom });
    setLinkFrom(null);
  };

  // 월 경계 (일 단위 확대 시 머리글)
  const months: { i: number; label: string }[] = [];
  for (let i = min; i < min + days; i++) {
    const s = fromIndex(i);
    if (i === min || s.endsWith('-01')) months.push({ i, label: `${Number(s.slice(0, 4))}년 ${Number(s.slice(5, 7))}월` });
  }
  const taskById = new Map(data.tasks.map((t) => [t.id, t]));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="확대 단위">
          {(['day', 'week'] as const).map((z) => (
            <button key={z} type="button" onClick={() => setZoom(z)} aria-pressed={zoom === z} className={cn('rounded px-2.5 py-1 text-xs', zoom === z ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}>
              {z === 'day' ? '일' : '주'}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={() => scroller.current && (scroller.current.scrollLeft = Math.max(0, (today - min - 3) * dw))}>오늘</Button>
        {canEdit && (
          <Button variant={linkFrom !== undefined ? 'default' : 'outline'} size="sm" onClick={() => setLinkFrom(linkFrom === undefined ? null : undefined)} aria-pressed={linkFrom !== undefined}>
            <Link2 />선행 연결
          </Button>
        )}
        <span className="text-xs text-muted-foreground" role="status">
          {linkFrom === null ? '먼저 선행 업무 막대를 누르세요.' : linkFrom ? `"${taskById.get(linkFrom)?.title}" 다음에 올 업무 막대를 누르세요.` : canEdit ? '막대를 끌어 일정을 옮기고, 양 끝을 끌어 시작일·마감일을 바꿉니다. 화살표를 누르면 연결을 해제합니다.' : '읽기 전용입니다.'}
        </span>
        <span className="ml-auto flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 bg-muted-foreground" />선행 관계</span>
          <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 bg-danger" />일정 충돌</span>
        </span>
      </div>

      <div ref={scroller} className="overflow-x-auto rounded-lg border border-border" data-testid="gantt">
        <div className="relative flex" style={{ width: width + 176 }}>
          {/* 왼쪽 업무명 열 (가로 스크롤 시 고정) */}
          <div className="sticky left-0 z-20 w-44 shrink-0 border-r border-border bg-background">
            <div className="flex h-12 items-end border-b border-border bg-muted/60 px-3 pb-1.5 text-[11px] text-muted-foreground">업무</div>
            {rows.map((r) => r.kind === 'group' ? (
              <div key={r.key} className="flex items-center bg-muted/40 px-3 text-[12px] font-semibold" style={{ height: GROUP_H }}>
                <span className="truncate">{r.label}</span>
              </div>
            ) : (
              <button key={r.key} onClick={() => onOpen(r.task.id)} className="flex w-full items-center gap-1 border-b border-border/60 px-3 text-left text-[13px] hover:underline" style={{ height: ROW_H }} title={r.task.title}>
                <span className={cn('truncate', r.task.status === 'DONE' && 'text-muted-foreground line-through')}>{r.task.title}</span>
                {r.task.recurrence && <Repeat className="size-3 shrink-0 text-muted-foreground" aria-label={describeRecurrence(r.task.recurrence)} />}
              </button>
            ))}
          </div>

          {/* 타임라인 */}
          <div className="relative" style={{ width }}>
            <div className="sticky top-0 z-10 h-12 border-b border-border bg-muted/60 text-[11px] text-muted-foreground">
              <div className="relative h-6">
                {months.map((m) => <span key={m.i} className="absolute top-1 whitespace-nowrap px-1.5 font-medium" style={{ left: x(m.i) }}>{m.label}</span>)}
              </div>
              <div className="relative h-6">
                {zoom === 'day'
                  ? Array.from({ length: days }, (_, k) => {
                    const s = fromIndex(min + k);
                    const dow = (min + k + 4) % 7; // 0=일
                    return <span key={k} className={cn('absolute top-0 flex h-6 items-center justify-center tabular-nums', (dow === 0 || dow === 6) && 'text-danger/70')} style={{ left: k * dw, width: dw }}>{Number(s.slice(8))}</span>;
                  })
                  : Array.from({ length: Math.ceil(days / 7) }, (_, k) => {
                    const s = fromIndex(min + k * 7);
                    return <span key={k} className="absolute top-0 flex h-6 items-center border-l border-border pl-1 tabular-nums" style={{ left: k * 7 * dw, width: 7 * dw }}>{Number(s.slice(5, 7))}/{Number(s.slice(8))}</span>;
                  })}
              </div>
            </div>

            <div className="relative" style={{ height: Math.max(height, ROW_H) }}>
              {/* 배경: 주말 음영 + 주 구분선 */}
              {Array.from({ length: days }, (_, k) => {
                const dow = (min + k + 4) % 7;
                if (zoom === 'day' && (dow === 0 || dow === 6)) return <div key={k} className="absolute inset-y-0 bg-muted/40" style={{ left: k * dw, width: dw }} aria-hidden />;
                if (dow === 1) return <div key={k} className="absolute inset-y-0 w-px bg-border/70" style={{ left: k * dw }} aria-hidden />;
                return null;
              })}
              {rows.map((r) => r.kind === 'group' ? <div key={r.key} className="absolute inset-x-0 bg-muted/30" style={{ top: r.y, height: GROUP_H }} aria-hidden /> : <div key={r.key} className="absolute inset-x-0 border-b border-border/60" style={{ top: r.y, height: ROW_H }} aria-hidden />)}

              {/* 오늘 선 */}
              {today >= min && today < min + days && <div className="absolute inset-y-0 z-[5] w-0.5 bg-accent" style={{ left: x(today) + dw / 2 }} aria-label="오늘" data-testid="gantt-today" />}

              {/* 마일스톤 마감 */}
              {rows.map((r) => r.kind === 'group' && r.due ? (
                <span key={r.key} className="absolute z-[6] size-3 rotate-45 border border-foreground bg-background" style={{ left: x(dayIndex(r.due)) + dw / 2 - 6, top: r.y + GROUP_H / 2 - 6 }} title={`${r.label} 마감 ${r.due.slice(0, 10)}`} />
              ) : null)}

              {/* 의존 관계 화살표 */}
              <svg className="absolute inset-0 z-[7] overflow-visible" width={width} height={height} style={{ pointerEvents: 'none' }}>
                <defs>
                  <marker id="gantt-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="fill-muted-foreground" /></marker>
                  <marker id="gantt-arrow-bad" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="fill-danger" /></marker>
                </defs>
                {data.dependencies.map((dep) => {
                  const from = taskById.get(dep.dependsOnId);
                  const to = taskById.get(dep.taskId);
                  const fr = rowOf.get(dep.dependsOnId);
                  const tr = rowOf.get(dep.taskId);
                  if (!from || !to || !fr || !tr) return null;
                  const a = geom(from);
                  const b = geom(to);
                  const conflict = b.s < a.e;
                  const x1 = a.right;
                  const y1 = fr.y + ROW_H / 2;
                  const x2 = b.left;
                  const y2 = tr.y + ROW_H / 2;
                  const mid = x2 - 10 >= x1 + 6 ? x2 - 10 : x1 + 8;
                  const d = x2 - 10 >= x1 + 6
                    ? `M${x1},${y1} H${mid} V${y2} H${x2}`
                    : `M${x1},${y1} H${mid} V${y1 + (y2 > y1 ? ROW_H / 2 : -ROW_H / 2)} H${x2 - 10} V${y2} H${x2}`;
                  return (
                    <g key={dep.id} data-testid="gantt-dependency" data-conflict={conflict ? 'true' : 'false'}>
                      <path d={d} fill="none" strokeWidth={1.5} className={conflict ? 'stroke-danger' : 'stroke-muted-foreground'} markerEnd={`url(#${conflict ? 'gantt-arrow-bad' : 'gantt-arrow'})`} />
                      {canEdit && (
                        <path d={d} fill="none" stroke="transparent" strokeWidth={10} style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                          onClick={() => { if (confirm(`"${from.title}" → "${to.title}" 연결을 해제할까요?`)) unlink.mutate({ taskId: to.id, depId: dep.id }); }}>
                          <title>{conflict ? '선행 업무 마감 전에 시작합니다 (눌러서 연결 해제)' : '눌러서 연결 해제'}</title>
                        </path>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* 업무 막대 */}
              {rows.map((r) => {
                if (r.kind !== 'task') return null;
                const t = r.task;
                const g = geom(t);
                const d = datesOf(t);
                const label = `${t.title}: ${d.startDate?.slice(0, 10) ?? '시작일 없음'} ~ ${d.dueDate?.slice(0, 10) ?? '마감일 없음'}`;
                const selected = linkFrom === t.id;
                const common = {
                  onPointerMove,
                  onPointerUp: (e: React.PointerEvent) => onPointerUp(e, t),
                  onPointerCancel: () => setDrag(null),
                  onClick: () => onBarClick(t),
                  title: label,
                  'aria-label': label,
                  'data-testid': 'gantt-bar',
                };
                if (g.point) {
                  return (
                    <button key={t.id} type="button" {...common} onPointerDown={(e) => onPointerDown(e, t, 'move')}
                      className={cn('absolute z-[8] size-3.5 rotate-45 rounded-[2px]', t.status === 'DONE' ? 'bg-gray-400' : 'bg-foreground', canEdit && 'cursor-grab touch-none', selected && 'ring-2 ring-accent ring-offset-1')}
                      style={{ left: g.left, top: r.y + ROW_H / 2 - 7 }} />
                  );
                }
                return (
                  <div key={t.id} role="button" tabIndex={0} {...common} onKeyDown={(e) => e.key === 'Enter' && onOpen(t.id)} onPointerDown={(e) => onPointerDown(e, t, 'move')}
                    className={cn('group absolute z-[8] flex items-center overflow-hidden rounded-sm px-1.5 text-[11px] text-background',
                      t.status === 'DONE' ? 'bg-gray-400 dark:bg-gray-600' : 'bg-foreground', canEdit && 'cursor-grab touch-none', drag?.id === t.id && 'opacity-80 shadow-lg', selected && 'ring-2 ring-accent ring-offset-1')}
                    style={{ left: g.left + 1, width: Math.max(6, g.right - g.left - 2), top: r.y + 8, height: ROW_H - 16 }}>
                    {canEdit && <span className="absolute inset-y-0 left-0 w-2 cursor-ew-resize opacity-0 group-hover:bg-background/30 group-hover:opacity-100" onPointerDown={(e) => onPointerDown(e, t, 'start')} aria-hidden data-testid="gantt-handle-start" />}
                    <span className="pointer-events-none truncate">{g.right - g.left > 60 ? t.title : ''}</span>
                    {canEdit && <span className="absolute inset-y-0 right-0 w-2 cursor-ew-resize opacity-0 group-hover:bg-background/30 group-hover:opacity-100" onPointerDown={(e) => onPointerDown(e, t, 'end')} aria-hidden data-testid="gantt-handle-end" />}
                  </div>
                );
              })}
              {rows.length === 0 && <p className="absolute left-3 top-2 text-xs text-muted-foreground">일정이 지정된 업무가 없습니다.</p>}
            </div>
          </div>
        </div>
      </div>

      {undated.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">일정 없음 ({undated.length})</h3>
          <ul className="flex flex-wrap gap-1.5">
            {undated.map((t) => <li key={t.id}><button onClick={() => onOpen(t.id)} className="rounded border border-border px-2 py-1 text-xs hover:bg-muted">{t.title}</button></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
