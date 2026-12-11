'use client';
import { addDays, differenceInCalendarDays, format, isToday, isWeekend, startOfWeek } from 'date-fns';
import { ko } from 'date-fns/locale';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CellDisplay } from './cells';
import type { ViewProps } from './table-view';
import { isComputed, type DbProperty, type DbRow } from './types';

const DAY_PX = { week: 64, month: 28, quarter: 10 } as const;
const SPAN = { week: 14, month: 42, quarter: 120 } as const;
type Zoom = keyof typeof DAY_PX;

const dayOf = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`);
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const titleOf = (title: DbProperty | undefined, r: DbRow) => (title && String(r.cells[title.id] ?? '')) || '제목 없음';

type Drag = { rowId: string; mode: 'move' | 'start' | 'end'; x: number; delta: number };

/**
 * 타임라인(간트) 보기: 날짜 속성의 시작~종료를 막대로.
 * 편집 권한이 있으면 막대를 끌어 옮기고, 양 끝을 끌어 기간을 바꾼다 (하루 단위).
 */
export function TimelineView({ properties, rows, canEdit, mutations, onOpenRow, dateProp, visible }: ViewProps & { dateProp?: DbProperty; visible: DbProperty[] }) {
  const [zoom, setZoom] = useState<Zoom>('month');
  const [anchor, setAnchor] = useState(() => addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), -7));
  const [drag, setDrag] = useState<Drag | null>(null);
  const moved = useRef(false);
  const title = properties.find((p) => p.type === 'TITLE');
  const label = visible.find((p) => p.type !== 'TITLE' && p.id !== dateProp?.id);
  const editable = canEdit && !!dateProp && !isComputed(dateProp);
  const px = DAY_PX[zoom];
  const days = useMemo(() => Array.from({ length: SPAN[zoom] }, (_, i) => addDays(anchor, i)), [anchor, zoom]);

  const { dated, undated } = useMemo(() => {
    const dated: { r: DbRow; s: Date; e: Date }[] = [];
    const undated: DbRow[] = [];
    for (const r of rows) {
      const v = dateProp ? (r.cells[dateProp.id] as { start?: string; end?: string } | undefined) : undefined;
      if (!v?.start) undated.push(r);
      else {
        const s = dayOf(v.start);
        const e = v.end ? dayOf(v.end) : s;
        dated.push({ r, s, e: e < s ? s : e });
      }
    }
    dated.sort((a, b) => a.s.getTime() - b.s.getTime() || a.e.getTime() - b.e.getTime());
    return { dated, undated };
  }, [rows, dateProp]);

  if (!dateProp) return <EmptyState title="타임라인에 사용할 날짜 속성이 없습니다" description="'날짜' 타입 속성을 추가한 뒤, 시작일과 종료일을 넣으면 막대로 표시됩니다." />;

  const shift = (dir: -1 | 1) => setAnchor(addDays(anchor, dir * Math.round(SPAN[zoom] / 2)));
  const begin = (ev: React.PointerEvent, rowId: string, mode: Drag['mode']) => {
    if (!editable || ev.button !== 0) return;
    ev.stopPropagation();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    moved.current = false;
    setDrag({ rowId, mode, x: ev.clientX, delta: 0 });
  };
  const onMove = (ev: React.PointerEvent) => {
    if (!drag) return;
    const delta = Math.round((ev.clientX - drag.x) / px);
    if (Math.abs(ev.clientX - drag.x) > 3) moved.current = true;
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const finish = (item: { r: DbRow; s: Date; e: Date }) => {
    const d = drag;
    setDrag(null);
    if (!d || !d.delta) return;
    let s = item.s;
    let e = item.e;
    if (d.mode === 'move') { s = addDays(s, d.delta); e = addDays(e, d.delta); }
    if (d.mode === 'start') s = addDays(s, d.delta) > e ? e : addDays(s, d.delta);
    if (d.mode === 'end') e = addDays(e, d.delta) < s ? s : addDays(e, d.delta);
    const same = iso(s) === iso(e);
    mutations.updateCells.mutate({ rowId: item.r.id, cells: { [dateProp.id]: same ? { start: iso(s) } : { start: iso(s), end: iso(e) } } });
  };
  const preview = (item: { r: DbRow; s: Date; e: Date }) => {
    if (!drag || drag.rowId !== item.r.id) return item;
    const k = drag.delta;
    if (drag.mode === 'move') return { ...item, s: addDays(item.s, k), e: addDays(item.e, k) };
    if (drag.mode === 'start') { const s = addDays(item.s, k); return { ...item, s: s > item.e ? item.e : s }; }
    const e = addDays(item.e, k);
    return { ...item, e: e < item.s ? item.s : e };
  };

  const width = days.length * px;
  return (
    <div className="rounded-lg border border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="이전" onClick={() => shift(-1)}><ChevronLeft /></Button>
          <Button variant="ghost" size="sm" onClick={() => setAnchor(addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), -7))}>오늘</Button>
          <Button variant="ghost" size="icon-sm" aria-label="다음" onClick={() => shift(1)}><ChevronRight /></Button>
          <h3 className="ml-1 text-sm font-semibold">{format(days[0], 'yyyy년 M월 d일', { locale: ko })} – {format(days[days.length - 1], 'M월 d일', { locale: ko })}</h3>
        </div>
        <div className="inline-flex rounded-lg bg-muted p-1" role="group" aria-label="확대">
          {(['week', 'month', 'quarter'] as const).map((z) => (
            <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)} className={cn('rounded-md px-2.5 py-0.5 text-[13px] font-medium', zoom === z ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
              {z === 'week' ? '2주' : z === 'month' ? '6주' : '4개월'}
            </button>
          ))}
        </div>
      </div>
      <div className="flex">
        {/* 왼쪽: 항목 이름 */}
        <div className="w-48 shrink-0 border-r border-border sm:w-60">
          <div className="h-12 border-b border-border px-3 py-2 text-xs text-muted-foreground">{dateProp.name} 기준 · {dated.length}개</div>
          {dated.map(({ r }) => (
            <button key={r.id} type="button" onClick={() => onOpenRow(r.id)} className="flex h-9 w-full items-center truncate border-b border-border/60 px-3 text-left text-sm hover:bg-muted/50">
              {titleOf(title, r)}
            </button>
          ))}
        </div>
        {/* 오른쪽: 날짜 축 + 막대 */}
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div style={{ width }} className="relative select-none">
            <div className="flex h-12 border-b border-border">
              {days.map((d) => (
                <div key={iso(d)} style={{ width: px }} className={cn('shrink-0 border-l border-border/40 text-center text-[11px] leading-tight text-muted-foreground', isWeekend(d) && 'bg-muted/40')}>
                  {(zoom !== 'quarter' || d.getDate() === 1 || d.getDay() === 1) && (
                    <>
                      <div className={cn('pt-1', d.getDate() === 1 && 'font-semibold text-foreground')}>{d.getDate() === 1 || d === days[0] ? format(d, 'M월', { locale: ko }) : ' '}</div>
                      <div className={cn(isToday(d) && 'mx-auto w-fit rounded-full bg-foreground px-1 text-background')}>{zoom === 'quarter' ? format(d, 'd') : format(d, zoom === 'week' ? 'd (EEE)' : 'd', { locale: ko })}</div>
                    </>
                  )}
                </div>
              ))}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 top-12 flex">
              {days.map((d) => <div key={iso(d)} style={{ width: px }} className={cn('shrink-0 border-l border-border/30', isWeekend(d) && 'bg-muted/30', isToday(d) && 'bg-danger/10')} />)}
            </div>
            {dated.map((item) => {
              const it = preview(item);
              const left = differenceInCalendarDays(it.s, days[0]) * px;
              const w = (differenceInCalendarDays(it.e, it.s) + 1) * px;
              const outside = left + w < 0 || left > width;
              const active = drag?.rowId === item.r.id;
              return (
                <div key={item.r.id} className="relative h-9 border-b border-border/60">
                  {!outside && (
                    <div
                      data-testid="timeline-bar"
                      className={cn(
                        'group/bar absolute top-1.5 flex h-6 items-center overflow-hidden rounded-md bg-foreground px-2 text-xs text-background',
                        editable && 'cursor-grab touch-none',
                        active && 'cursor-grabbing shadow-lg ring-2 ring-ring',
                      )}
                      style={{ left: Math.max(left, 0), width: Math.max(left < 0 ? w + left : w, 8) }}
                      title={`${titleOf(title, item.r)} · ${format(it.s, 'M/d')}${iso(it.s) !== iso(it.e) ? ` – ${format(it.e, 'M/d')}` : ''}`}
                      onPointerDown={(ev) => begin(ev, item.r.id, 'move')}
                      onPointerMove={onMove}
                      onPointerUp={() => finish(item)}
                      onPointerCancel={() => setDrag(null)}
                      onClick={() => !moved.current && onOpenRow(item.r.id)}
                    >
                      {editable && <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize group-hover/bar:bg-background/30" onPointerDown={(ev) => begin(ev, item.r.id, 'start')} />}
                      <span className="truncate">{titleOf(title, item.r)}</span>
                      {label && <span className="ml-2 hidden truncate opacity-75 sm:inline"><CellDisplay prop={label} value={item.r.cells[label.id]} /></span>}
                      {editable && <span aria-hidden className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize group-hover/bar:bg-background/30" onPointerDown={(ev) => begin(ev, item.r.id, 'end')} />}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {undated.length > 0 && (
        <details className="border-t border-border px-3 py-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground">날짜 없는 항목 {undated.length}개</summary>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {undated.map((r) => (
              <li key={r.id}><button type="button" onClick={() => onOpenRow(r.id)} className="rounded bg-muted px-2 py-0.5 text-xs hover:bg-gray-200 dark:hover:bg-gray-800">{titleOf(title, r)}</button></li>
            ))}
          </ul>
        </details>
      )}
      {editable && <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">막대를 끌어 일정을 옮기고, 양 끝을 끌어 기간을 바꿀 수 있습니다.</p>}
    </div>
  );
}
