'use client';
import { ROLE_RANK } from '@oogam/shared';
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameMonth, isToday, startOfDay, startOfMonth, startOfWeek, subDays, subMonths, subWeeks } from 'date-fns';
import { ko } from 'date-fns/locale';
import { CheckSquare, ChevronLeft, ChevronRight, DoorOpen, Link2, Lock, Plus, Repeat, TreePalm } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { Switch } from '@/components/ui/misc';
import { useCan, useMe } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { RESPONSE_LABELS, occKey, useCalendarMutations, useEvents, useInvitations, useLeaveToday, useResources, type BookingItem, type EventKind, type TaskItem } from './api';
import { EventDialog } from './event-dialog';
import { ExternalEventDialog, GoogleSyncDialog, useExternalCalendars, useGoogleAutoSync, useExternalEvents, type DisplayEvent } from './google-sync';
import { ResourcesDialog } from './resources-dialog';
import { useScopePrompt } from './series-scope';
import { dayKey, eventDays, rangeLabel, timeLabel } from './utils';

const HOUR_PX = 44;
const SNAP_MIN = 15;
type Mode = 'month' | 'week' | 'day';
type OpenFn = (e: DisplayEvent) => void;
type MoveFn = (e: DisplayEvent, startAt: Date, endAt: Date) => void;

/** 내 회의실·장비 예약 → 읽기 전용 표시 항목 (끌어 옮기기·수정 불가, 누르면 예약 화면으로) */
const BOOKING_COLOR = '#0ea5e9';
function bookingToDisplay(b: BookingItem): DisplayEvent {
  return {
    id: `booking:${b.id}`, title: `${b.status === 'PENDING' ? '[승인 대기] ' : ''}${b.title}`, description: null, location: b.resource.location,
    startAt: b.startAt, endAt: b.endAt, allDay: false, isPrivate: false, projectId: null, departmentId: null, recurrence: null, createdById: '',
    attendees: [], myResponse: null, canEdit: false,
    external: { calendarId: 'reservations', name: `예약 · ${b.resource.name}`, color: BOOKING_COLOR },
  };
}

const LEAVE_CHIP = 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100';

function EventChip({ e, onOpen }: { e: DisplayEvent; onOpen: OpenFn }) {
  const declined = e.myResponse === 'DECLINED';
  const leave = e.kind === 'LEAVE';
  return (
    <button
      type="button"
      onClick={() => onOpen(e)}
      className={cn(
        'flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-xs',
        leave ? LEAVE_CHIP : e.allDay && !e.external ? 'bg-foreground text-background' : 'hover:bg-muted',
        e.myResponse === 'PENDING' && 'border border-dashed border-foreground/40 bg-transparent text-foreground',
        declined && 'line-through opacity-50',
      )}
      title={`${e.title} · ${rangeLabel(e)}${e.external ? ` · ${e.external.name}` : ''}${e.resources?.length ? ` · ${e.resources.map((r) => r.name).join(', ')}` : ''}`}
      style={e.external && e.allDay ? { background: `${e.external.color}26`, boxShadow: `inset 3px 0 0 ${e.external.color}` } : undefined}
    >
      {leave ? <TreePalm className="size-3 shrink-0" aria-label="휴가·부재" /> : (!e.allDay || e.external) && <span className={cn('size-1.5 shrink-0 rounded-full', !e.external && 'bg-foreground')} style={e.external ? { background: e.external.color } : undefined} aria-hidden />}
      {!e.allDay && <span className="tabular-nums text-muted-foreground">{timeLabel(e)}</span>}
      {e.isPrivate && <Lock className="size-3 shrink-0" aria-label="비공개" />}
      {e.recurring && <Repeat className="size-3 shrink-0 opacity-60" aria-label="반복" />}
      <span className="truncate">{e.title}</span>
    </button>
  );
}

function TaskChip({ t }: { t: TaskItem }) {
  return (
    <Link href={t.href} className={cn('flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted', t.status === 'DONE' && 'line-through')} title={`업무 마감: ${t.title}`}>
      <CheckSquare className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{t.project ? `${t.project.key} · ` : ''}{t.title}</span>
    </Link>
  );
}

function MonthGrid({ month, events, tasks, onOpen, onCreate, onDay }: { month: Date; events: DisplayEvent[]; tasks: TaskItem[]; onOpen: OpenFn; onCreate?: (d: Date) => void; onDay: (d: Date) => void }) {
  const days = useMemo(() => {
    const out: Date[] = [];
    for (let d = startOfWeek(startOfMonth(month)); d <= endOfWeek(endOfMonth(month)); d = addDays(d, 1)) out.push(d);
    return out;
  }, [month]);
  const byDay = useMemo(() => {
    const map = new Map<string, DisplayEvent[]>();
    for (const e of events) for (const k of eventDays(e)) map.set(k, [...(map.get(k) ?? []), e]);
    // 휴가 → 종일 → 시간 순
    for (const list of map.values()) list.sort((a, b) => Number(b.kind === 'LEAVE') - Number(a.kind === 'LEAVE') || Number(b.allDay) - Number(a.allDay) || a.startAt.localeCompare(b.startAt));
    return map;
  }, [events]);
  const tasksByDay = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    for (const t of tasks) map.set(t.dueDate.slice(0, 10), [...(map.get(t.dueDate.slice(0, 10)) ?? []), t]);
    return map;
  }, [tasks]);

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="grid grid-cols-7 border-b border-border bg-muted/40 text-center text-xs text-muted-foreground">
        {['일', '월', '화', '수', '목', '금', '토'].map((d) => <div key={d} className="py-2">{d}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const k = dayKey(d);
          const evs = byDay.get(k) ?? [];
          const ts = tasksByDay.get(k) ?? [];
          const shown = evs.slice(0, 3);
          return (
            <div key={k} className={cn('group min-h-28 border-b border-r border-border p-1 [&:nth-child(7n)]:border-r-0', !isSameMonth(d, month) && 'bg-muted/30 text-muted-foreground')}>
              <div className="mb-0.5 flex items-center justify-between">
                <button type="button" onClick={() => onDay(d)} className={cn('flex size-6 items-center justify-center rounded-full text-xs tabular-nums hover:bg-muted', isToday(d) && 'bg-foreground font-semibold text-background hover:bg-foreground')} aria-label={`${format(d, 'M월 d일')} 하루 보기`}>{format(d, 'd')}</button>
                {onCreate && (
                  <button type="button" onClick={() => onCreate(d)} className="rounded p-0.5 opacity-0 hover:bg-muted group-hover:opacity-100 focus:opacity-100" aria-label={`${format(d, 'M월 d일')} 일정 추가`}><Plus className="size-3.5" /></button>
                )}
              </div>
              <div className="space-y-0.5">
                {shown.map((e) => <EventChip key={occKey(e)} e={e} onOpen={onOpen} />)}
                {evs.length > shown.length && <button type="button" onClick={() => onDay(d)} className="px-1.5 text-[11px] text-muted-foreground hover:underline">+{evs.length - shown.length}개 더</button>}
                {ts.slice(0, 2).map((t) => <TaskChip key={t.id} t={t} />)}
                {ts.length > 2 && <p className="px-1.5 text-[11px] text-muted-foreground">업무 +{ts.length - 2}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type DragState = { key: string; mode: 'move' | 'resize'; x: number; y: number; colWidth: number; dMin: number; dDay: number; moved: boolean };

/**
 * 주간·일간 보기: 종일 영역 + 시간 그리드 (겹치는 일정은 열로 나눠 배치).
 * 내 일정은 끌어서 시간을 옮기고, 아래 손잡이를 끌어서 길이를 바꾼다 (15분 단위).
 */
function TimeGrid({ start, dayCount, events, tasks, onOpen, onCreate, onMove }: { start: Date; dayCount: number; events: DisplayEvent[]; tasks: TaskItem[]; onOpen: OpenFn; onCreate?: (d: Date) => void; onMove?: MoveFn }) {
  const days = useMemo(() => Array.from({ length: dayCount }, (_, i) => addDays(start, i)), [start, dayCount]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const suppressClick = useRef(false);
  const cols = { gridTemplateColumns: `3.5rem repeat(${dayCount}, minmax(0, 1fr))` };
  const layout = useMemo(() => {
    const perDay = new Map<string, { e: DisplayEvent; top: number; height: number; lane: number; lanes: number }[]>();
    for (const d of days) {
      const k = dayKey(d);
      const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const items = events
        .filter((e) => !e.allDay && eventDays(e).includes(k))
        .map((e) => {
          const s = Math.max(new Date(e.startAt).getTime(), dayStart);
          const en = Math.min(new Date(e.endAt).getTime(), dayStart + 86_400_000);
          const top = ((s - dayStart) / 3_600_000) * HOUR_PX;
          return { e, top, height: Math.max(((en - s) / 3_600_000) * HOUR_PX, 18), lane: 0, lanes: 1 };
        })
        .sort((a, b) => a.top - b.top);
      const laneEnds: number[] = [];
      for (const it of items) {
        let lane = laneEnds.findIndex((end) => end <= it.top);
        if (lane < 0) lane = laneEnds.length;
        laneEnds[lane] = it.top + it.height;
        it.lane = lane;
      }
      items.forEach((it) => (it.lanes = Math.max(1, laneEnds.length)));
      perDay.set(k, items);
    }
    return perDay;
  }, [events, days]);

  const draggable = (e: DisplayEvent) => !!onMove && !e.external && e.canEdit;

  const begin = (ev: React.PointerEvent, e: DisplayEvent, mode: DragState['mode']) => {
    if (!draggable(e) || ev.button !== 0) return;
    ev.stopPropagation();
    const col = (ev.currentTarget as HTMLElement).closest('[data-day-col]') as HTMLElement | null;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    setDrag({ key: occKey(e), mode, x: ev.clientX, y: ev.clientY, colWidth: col?.getBoundingClientRect().width ?? 100, dMin: 0, dDay: 0, moved: false });
  };
  const moveTo = (ev: React.PointerEvent) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    const moved = drag.moved || Math.abs(dx) > 4 || Math.abs(dy) > 4;
    const dMin = Math.round(((dy / HOUR_PX) * 60) / SNAP_MIN) * SNAP_MIN;
    const dDay = drag.mode === 'move' ? Math.round(dx / drag.colWidth) : 0;
    if (moved !== drag.moved || dMin !== drag.dMin || dDay !== drag.dDay) setDrag({ ...drag, moved, dMin, dDay });
  };
  const end = (e: DisplayEvent) => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (!d.moved) return;
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 0);
    if (!d.dMin && !d.dDay) return;
    const s = new Date(e.startAt);
    const en = new Date(e.endAt);
    const shift = d.dDay * 86_400_000 + d.dMin * 60_000;
    if (d.mode === 'move') onMove?.(e, new Date(s.getTime() + shift), new Date(en.getTime() + shift));
    else onMove?.(e, s, new Date(Math.max(en.getTime() + d.dMin * 60_000, s.getTime() + SNAP_MIN * 60_000)));
  };

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="grid border-b border-border bg-muted/40 text-center text-xs" style={cols}>
        <div />
        {days.map((d) => (
          <div key={dayKey(d)} className="py-2">
            <span className="text-muted-foreground">{format(d, 'EEE', { locale: ko })}</span>{' '}
            <span className={cn('inline-flex size-6 items-center justify-center rounded-full tabular-nums', isToday(d) && 'bg-foreground font-semibold text-background')}>{format(d, 'd')}</span>
          </div>
        ))}
      </div>
      <div className="grid border-b border-border" style={cols}>
        <div className="px-1 py-1 text-right text-[11px] text-muted-foreground">종일</div>
        {days.map((d) => {
          const k = dayKey(d);
          return (
            <div key={k} className="min-h-8 space-y-0.5 border-l border-border p-0.5">
              {events.filter((e) => e.allDay && eventDays(e).includes(k)).map((e) => <EventChip key={occKey(e)} e={e} onOpen={onOpen} />)}
              {tasks.filter((t) => t.dueDate.slice(0, 10) === k).map((t) => <TaskChip key={t.id} t={t} />)}
            </div>
          );
        })}
      </div>
      <div
        className="max-h-[36rem] overflow-y-auto"
        ref={(el) => {
          // 처음 열 때 오전 8시 근처로 스크롤
          if (el && !el.dataset.scrolled) {
            el.scrollTop = HOUR_PX * 8;
            el.dataset.scrolled = '1';
          }
        }}
      >
        <div className={cn('grid select-none', drag?.moved && 'cursor-grabbing')} style={{ ...cols, height: HOUR_PX * 24 }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="absolute right-1 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground" style={{ top: h * HOUR_PX }}>{h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}</div>
            ))}
          </div>
          {days.map((d) => {
            const k = dayKey(d);
            return (
              <div key={k} data-day-col className="relative border-l border-border">
                {Array.from({ length: 24 }, (_, h) => (
                  <button
                    key={h}
                    type="button"
                    disabled={!onCreate}
                    onClick={(ev) => {
                      // 클릭한 위치에 맞춰 정각/30분으로 만들기
                      const half = ev.nativeEvent.offsetY > HOUR_PX / 2 ? 30 : 0;
                      onCreate?.(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, half));
                    }}
                    className="absolute inset-x-0 border-t border-border/60 hover:bg-muted/40 disabled:hover:bg-transparent"
                    style={{ top: h * HOUR_PX, height: HOUR_PX }}
                    aria-label={`${format(d, 'M월 d일')} ${h}시 일정 추가`}
                    tabIndex={-1}
                  />
                ))}
                {isToday(d) && <NowLine />}
                {(layout.get(k) ?? []).map(({ e, top, height, lane, lanes }) => {
                  const key = occKey(e);
                  const active = !!drag && drag.key === key && drag.moved;
                  const dy = active ? (drag.dMin / 60) * HOUR_PX : 0;
                  const h = active && drag.mode === 'resize' ? Math.max(height + dy, HOUR_PX / 4) : height;
                  const style: React.CSSProperties = {
                    top: active && drag.mode === 'move' ? top + dy : top,
                    height: h,
                    left: `calc(${(lane / lanes) * 100}% + 1px)`,
                    width: `calc(${100 / lanes}% - 2px)`,
                    transform: active && drag.dDay ? `translateX(${drag.dDay * drag.colWidth}px)` : undefined,
                    zIndex: active ? 20 : undefined,
                    ...(e.external ? { background: e.external.color, color: '#fff' } : {}),
                  };
                  const leave = e.kind === 'LEAVE';
                  return (
                    <div
                      key={key}
                      data-testid="time-event"
                      className={cn(
                        'group/ev absolute overflow-hidden rounded-md border border-background text-[11px] leading-tight',
                        leave ? LEAVE_CHIP : 'bg-foreground text-background',
                        e.myResponse === 'PENDING' && 'border-dashed border-foreground bg-background text-foreground',
                        e.myResponse === 'DECLINED' && 'opacity-40',
                        active && 'shadow-lg ring-2 ring-ring',
                        draggable(e) && 'cursor-grab touch-none',
                      )}
                      style={style}
                      onPointerDown={(ev) => begin(ev, e, 'move')}
                      onPointerMove={moveTo}
                      onPointerUp={() => end(e)}
                      onPointerCancel={() => setDrag(null)}
                    >
                      <button
                        type="button"
                        onClick={() => !suppressClick.current && onOpen(e)}
                        className="block h-full w-full px-1.5 py-0.5 text-left"
                        title={`${e.title} · ${rangeLabel(e)}${e.external ? ` · ${e.external.name}` : ''}${draggable(e) ? ' · 끌어서 시간 변경' : ''}`}
                      >
                        <span className="block truncate font-medium">{e.isPrivate ? '🔒 ' : ''}{e.recurring ? '↻ ' : ''}{e.title}</span>
                        {h > 30 && (
                          <span className="block truncate opacity-80">
                            {active ? previewLabel(e, drag) : timeLabel(e)}{e.location ? ` · ${e.location}` : ''}{e.resources?.length ? ` · ${e.resources.map((r) => r.name).join(', ')}` : ''}
                          </span>
                        )}
                      </button>
                      {draggable(e) && (
                        <span
                          aria-hidden
                          data-resize-handle
                          className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize opacity-0 group-hover/ev:bg-background/30 group-hover/ev:opacity-100"
                          onPointerDown={(ev) => begin(ev, e, 'resize')}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function previewLabel(e: DisplayEvent, d: DragState) {
  const s = new Date(e.startAt);
  const en = new Date(e.endAt);
  const shift = d.dDay * 86_400_000 + d.dMin * 60_000;
  if (d.mode === 'move') return `${format(new Date(s.getTime() + shift), 'M/d HH:mm')} – ${format(new Date(en.getTime() + shift), 'HH:mm')}`;
  return `${format(s, 'HH:mm')} – ${format(new Date(Math.max(en.getTime() + d.dMin * 60_000, s.getTime() + SNAP_MIN * 60_000)), 'HH:mm')}`;
}

function NowLine() {
  const now = new Date();
  const top = ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_PX;
  return <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top }} />;
}

export function CalendarPage() {
  const can = useCan();
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>('month');
  const [cursor, setCursor] = useState(() => new Date());
  const [showTasks, setShowTasks] = useState(true);
  const [mine, setMine] = useState(false);
  const [resourceId, setResourceId] = useState('');
  const [creating, setCreating] = useState<{ date: Date; kind: EventKind } | null>(null);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [showGoogle, setShowGoogle] = useState(true);
  const [extOpen, setExtOpen] = useState<DisplayEvent | null>(null);
  const [overrides, setOverrides] = useState<Record<string, { startAt: string; endAt: string }>>({});
  const [scopeDialog, askScope] = useScopePrompt();
  const eventId = params.get('event');
  useGoogleAutoSync();
  const googleResult = params.get('google');
  useEffect(() => {
    if (!googleResult) return;
    if (googleResult === 'connected') toast.success('구글 캘린더를 연결했습니다. 일정을 맞추는 중입니다.');
    else if (googleResult === 'error') toast.error('구글 캘린더 연결에 실패했습니다. 다시 시도해 주세요.');
    else if (googleResult === 'cancelled') toast('구글 캘린더 연결을 취소했습니다.');
    const sp = new URLSearchParams(params.toString());
    sp.delete('google');
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  }, [googleResult, params, pathname, router]);
  const occ = params.get('occ');
  const canWrite = can('calendar.write');
  const isManager = ((ROLE_RANK as Record<string, number>)[me.role.key] ?? 0) >= ROLE_RANK.MANAGER;

  const { from, to } = useMemo(() => {
    if (mode === 'month') return { from: startOfWeek(startOfMonth(cursor)), to: addDays(endOfWeek(endOfMonth(cursor)), 1) };
    if (mode === 'day') {
      const s = startOfDay(cursor);
      return { from: s, to: addDays(s, 1) };
    }
    const s = startOfWeek(cursor);
    return { from: s, to: addDays(s, 7) };
  }, [mode, cursor]);
  const q = useEvents(from, to, { tasks: showTasks && can('projects.read'), mine, resourceId });
  const resources = useResources();
  const externals = useExternalCalendars();
  const hasExternal = (externals.data?.length ?? 0) > 0;
  const ext = useExternalEvents(from, to, hasExternal && showGoogle && !resourceId);
  const invitations = useInvitations();
  const leaveToday = useLeaveToday();
  const m = useCalendarMutations();

  const setEvent = (id: string | null, occurrence?: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set('event', id);
    else sp.delete('event');
    if (id && occurrence) sp.set('occ', occurrence);
    else sp.delete('occ');
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  };
  const nav = (dir: -1 | 1) => {
    if (mode === 'month') setCursor(dir < 0 ? subMonths(cursor, 1) : addMonths(cursor, 1));
    else if (mode === 'week') setCursor(dir < 0 ? subWeeks(cursor, 1) : addWeeks(cursor, 1));
    else setCursor(dir < 0 ? subDays(cursor, 1) : addDays(cursor, 1));
  };
  const title =
    mode === 'month' ? format(cursor, 'yyyy년 M월', { locale: ko })
      : mode === 'day' ? format(cursor, 'yyyy년 M월 d일 (EEE)', { locale: ko })
        : `${format(from, 'yyyy년 M월 d일', { locale: ko })} – ${format(addDays(from, 6), 'M월 d일', { locale: ko })}`;
  const own = q.data?.events;
  const extEvents = hasExternal && showGoogle && !resourceId ? ext.data?.events : undefined;
  const bookingItems = q.data?.bookings;
  const events = useMemo<DisplayEvent[]>(
    () => [...(own ?? []).map((e) => (overrides[occKey(e)] ? { ...e, ...overrides[occKey(e)] } : e)), ...(extEvents ?? []), ...(bookingItems ?? []).map(bookingToDisplay)],
    [own, extEvents, overrides, bookingItems],
  );
  const openEvent: OpenFn = (e) => (e.id.startsWith('booking:') ? router.push(`/admin/reservations?booking=${e.id.slice(8)}`) : e.id.startsWith('ext:') ? setExtOpen(e) : setEvent(e.id, e.occurrenceStart));
  const tasks = resourceId ? [] : q.data?.tasks ?? [];

  /** 끌어서 옮기기/늘이기 → 반복 일정이면 범위를 묻고 저장 */
  const onMove: MoveFn = async (e, startAt, endAt) => {
    let scope: 'this' | 'following' | 'all' | undefined;
    if (e.recurring && e.occurrenceStart) {
      const s = await askScope('edit');
      if (!s) return;
      scope = s;
    }
    const key = occKey(e);
    setOverrides((o) => ({ ...o, [key]: { startAt: startAt.toISOString(), endAt: endAt.toISOString() } }));
    m.update.mutate(
      { id: e.id, startAt: startAt.toISOString(), endAt: endAt.toISOString(), ...(scope ? { scope, occurrenceStart: e.occurrenceStart } : {}) },
      {
        onSettled: () =>
          setOverrides((o) => {
            const next = { ...o };
            delete next[key];
            return next;
          }),
      },
    );
  };

  const createAt = (date: Date, kind: EventKind = 'EVENT') => setCreating({ date, kind });

  return (
    <>
      <PageHeader
        title="캘린더"
        description="팀 일정, 휴가, 회의실 예약과 내 업무 마감일을 한눈에 확인하세요."
        actions={
          <>
            <Button variant="outline" onClick={() => setGoogleOpen(true)}><Link2 />구글 캘린더</Button>
            {isManager && canWrite && <Button variant="outline" onClick={() => setResourcesOpen(true)}><DoorOpen />회의실·장비</Button>}
            {canWrite && <Button variant="outline" onClick={() => createAt(new Date(), 'LEAVE')}><TreePalm />휴가·부재</Button>}
            {canWrite && <Button onClick={() => createAt(new Date())}><Plus />새 일정</Button>}
          </>
        }
      />
      {(ext.data?.errors.length ?? 0) > 0 && showGoogle && (
        <p role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          구글 캘린더 일부를 새로 가져오지 못했습니다 ({ext.data!.errors.map((x) => x.name).join(', ')}). <button type="button" className="underline underline-offset-2" onClick={() => setGoogleOpen(true)}>연결 확인</button>
        </p>
      )}

      {(leaveToday.data?.length ?? 0) > 0 && (
        <p className={cn('mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-sm', LEAVE_CHIP)}>
          <TreePalm className="size-4" aria-hidden />
          <span className="font-medium">오늘 부재</span>
          {leaveToday.data!.map((l) => <span key={l.id}>{l.title}</span>)}
        </p>
      )}

      {(invitations.data?.length ?? 0) > 0 && (
        <section aria-labelledby="inv-h" className="mb-5 rounded-lg border border-border p-4">
          <h2 id="inv-h" className="mb-3 text-sm font-semibold">응답 대기 중인 초대 {invitations.data!.length}건</h2>
          <ul className="divide-y divide-border">
            {invitations.data!.map((e) => (
              <li key={e.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <button type="button" onClick={() => setEvent(e.id)} className="min-w-0 text-left text-sm">
                  <span className="block truncate font-medium hover:underline">{e.title}</span>
                  <span className="text-xs text-muted-foreground">{rangeLabel(e)}{e.recurrence ? ' · 반복' : ''}{e.location ? ` · ${e.location}` : ''}</span>
                </button>
                <div className="flex shrink-0 gap-1.5">
                  {(['ACCEPTED', 'TENTATIVE', 'DECLINED'] as const).map((r) => (
                    <Button key={r} size="sm" variant={r === 'ACCEPTED' ? 'default' : 'outline'} onClick={() => m.respond.mutate({ id: e.id, response: r })}>{RESPONSE_LABELS[r]}</Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="이전" onClick={() => nav(-1)}><ChevronLeft /></Button>
          <Button variant="outline" size="sm" onClick={() => setCursor(new Date())}>오늘</Button>
          <Button variant="ghost" size="icon-sm" aria-label="다음" onClick={() => nav(1)}><ChevronRight /></Button>
          <h2 className="ml-2 text-base font-semibold" aria-live="polite">{title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {(resources.data?.length ?? 0) > 0 && (
            <NativeSelect aria-label="회의실·장비 예약 보기" value={resourceId} onChange={(e) => setResourceId(e.target.value)} className="h-8 w-auto">
              <option value="">모든 일정</option>
              {resources.data!.map((r) => <option key={r.id} value={r.id}>{r.name} 예약</option>)}
            </NativeSelect>
          )}
          {can('projects.read') && !resourceId && (
            <label className="flex items-center gap-2"><Switch checked={showTasks} onCheckedChange={setShowTasks} />업무 마감일</label>
          )}
          <label className="flex items-center gap-2"><Switch checked={mine} onCheckedChange={setMine} />내 일정만</label>
          {hasExternal && !resourceId && <label className="flex items-center gap-2"><Switch checked={showGoogle} onCheckedChange={setShowGoogle} />구글 일정</label>}
          <div className="inline-flex rounded-lg bg-muted p-1" role="group" aria-label="보기 전환">
            {(['month', 'week', 'day'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={cn('rounded-md px-3 py-1 text-[13px] font-medium', mode === k ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
                {k === 'month' ? '월' : k === 'week' ? '주' : '일'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <div className={cn('transition-opacity', q.isFetching && 'opacity-70')}>
          {mode === 'month' ? (
            <MonthGrid month={cursor} events={events} tasks={tasks} onOpen={openEvent} onCreate={canWrite ? (d) => createAt(d) : undefined} onDay={(d) => { setCursor(d); setMode('day'); }} />
          ) : (
            <TimeGrid start={from} dayCount={mode === 'day' ? 1 : 7} events={events} tasks={tasks} onOpen={openEvent} onCreate={canWrite ? (d) => createAt(d) : undefined} onMove={canWrite ? (e, s, en) => void onMove(e, s, en) : undefined} />
          )}
          {!q.isLoading && events.length === 0 && tasks.length === 0 && (
            <p className="mt-3 text-center text-sm text-muted-foreground">이 기간에 표시할 일정이 없습니다.{canWrite && ' 날짜를 눌러 일정을 추가하세요.'}</p>
          )}
          {mode !== 'month' && canWrite && <p className="mt-2 text-xs text-muted-foreground">내 일정은 끌어서 시간을 옮기고, 아래 끝을 끌어서 길이를 바꿀 수 있습니다.</p>}
        </div>
      )}

      {scopeDialog}
      <GoogleSyncDialog open={googleOpen} onOpenChange={setGoogleOpen} />
      <ResourcesDialog open={resourcesOpen} onOpenChange={setResourcesOpen} />
      <ExternalEventDialog event={extOpen} onClose={() => setExtOpen(null)} />
      <EventDialog
        open={!!eventId || !!creating}
        eventId={eventId}
        occurrenceStart={occ}
        initialDate={creating?.date ?? null}
        initialKind={creating?.kind ?? 'EVENT'}
        canWrite={canWrite}
        onClose={() => {
          setCreating(null);
          setEvent(null);
        }}
      />
    </>
  );
}
