'use client';
import { CalendarClock, Car, ChevronLeft, ChevronRight, DoorOpen, Package, Pencil, Plus, Projector, Stamp } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { RESOURCE_TYPE_LABEL, useApprovals, useBooking, useBookingsRange, useMyBookings, useResources, useReservationMutations, type Booking, type Resource, type ResourceType } from './api';
import { BookingDetailDialog, StatusBadge } from './booking-detail';
import { BookingDialog, type BookingDraft } from './booking-dialog';
import { ResourceDialog } from './resource-dialog';
import {
  addDaysKey, dayLabel, dragRange, durationLabel, gridBounds, hhmm, layoutBlocks, nowLine, rangeLabel, tapRange, toIso, todayKey, weekKeys, yToMinute,
} from './time-grid';

const PX_PER_MIN = 0.8; // 1시간 = 48px
type Mode = 'day' | 'week';
type Tab = 'timeline' | 'mine' | 'approvals' | 'resources';

export const ResourceTypeIcon = ({ type, className }: { type: ResourceType; className?: string }) => {
  const I = type === 'ROOM' ? DoorOpen : type === 'EQUIPMENT' ? Projector : type === 'VEHICLE' ? Car : Package;
  return <I className={className} aria-hidden />;
};

interface Column { key: string; dateKey: string; resource: Resource; label: string; sub?: string }

/** 회의실·장비 예약: 타임라인(일·주) · 내 예약 · 승인 대기 · 자원 관리 */
export function ReservationsPage() {
  const can = useCan();
  const manage = can('reservations.manage');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const resources = useResources(manage);
  const all = resources.data ?? [];
  const active = all.filter((r) => r.active);
  const isApprover = active.some((r) => r.isApprover);

  const tab = (params.get('tab') as Tab | null) ?? 'timeline';
  const bookingId = params.get('booking');
  const focusResource = params.get('resource');
  const setParams = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  };

  const [creating, setCreating] = useState<BookingDraft | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Booking | null>(null);
  const [resourceEdit, setResourceEdit] = useState<{ open: boolean; resource: Resource | null }>({ open: false, resource: null });
  const detail = useBooking(bookingId);

  const openCreate = (d: BookingDraft | null) => {
    setCreating(d);
    setCreateOpen(true);
  };

  return (
    <>
      <PageHeader
        title="회의실·장비 예약"
        description="회의실·장비·차량을 시간 단위로 예약하세요. 같은 시간에는 한 번만 예약할 수 있습니다."
        actions={
          <>
            {manage && <Button variant="outline" onClick={() => setResourceEdit({ open: true, resource: null })}><Plus />자원 등록</Button>}
            <Button onClick={() => openCreate(null)} disabled={!active.some((r) => r.canBook)}><CalendarClock />예약하기</Button>
          </>
        }
      />
      {resources.error ? <ErrorState error={resources.error} /> : (
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === 'timeline' ? null : v })}>
          <TabsList>
            <TabsTrigger value="timeline">타임라인</TabsTrigger>
            <TabsTrigger value="mine">내 예약</TabsTrigger>
            {isApprover && <TabsTrigger value="approvals"><Stamp />승인 대기</TabsTrigger>}
            {manage && <TabsTrigger value="resources">자원 관리</TabsTrigger>}
          </TabsList>
          <TabsContent value="timeline">
            {resources.isLoading ? <LoadingRows rows={6} /> : active.length === 0 ? (
              <EmptyState icon={DoorOpen} title="예약할 수 있는 자원이 없습니다" description={manage ? '자원 등록에서 회의실·장비를 추가하세요.' : '관리자가 회의실·장비를 등록하면 예약할 수 있습니다.'} />
            ) : (
              <Timeline resources={active} focusResource={focusResource} onCreate={openCreate} onOpen={(b) => setParams({ booking: b.id })} />
            )}
          </TabsContent>
          <TabsContent value="mine"><MyBookings onOpen={(b) => setParams({ booking: b.id })} /></TabsContent>
          {isApprover && <TabsContent value="approvals"><Approvals onOpen={(b) => setParams({ booking: b.id })} /></TabsContent>}
          {manage && (
            <TabsContent value="resources">
              <ResourceTable resources={all} onEdit={(r) => setResourceEdit({ open: true, resource: r })} />
            </TabsContent>
          )}
        </Tabs>
      )}

      <BookingDialog open={createOpen} onOpenChange={setCreateOpen} resources={active} draft={creating} />
      <BookingDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} resources={all} booking={editing} />
      <BookingDetailDialog
        booking={bookingId ? detail.data ?? null : null}
        onClose={() => setParams({ booking: null })}
        onEdit={(b) => {
          setParams({ booking: null });
          setEditing(b);
        }}
      />
      <ResourceDialog open={resourceEdit.open} onOpenChange={(o) => setResourceEdit((s) => ({ ...s, open: o }))} resource={resourceEdit.resource} />
    </>
  );
}

// ───────────── 타임라인 ─────────────
function Timeline({ resources, focusResource, onCreate, onOpen }: { resources: Resource[]; focusResource: string | null; onCreate: (d: BookingDraft) => void; onOpen: (b: Booking) => void }) {
  const [day, setDay] = useState(todayKey());
  const [mode, setMode] = useState<Mode>(focusResource ? 'week' : 'day');
  const [typeFilter, setTypeFilter] = useState<ResourceType | ''>('');
  const [weekResource, setWeekResource] = useState(focusResource && resources.some((r) => r.id === focusResource) ? focusResource : resources[0]?.id ?? '');
  const shown = resources.filter((r) => !typeFilter || r.type === typeFilter);
  const week = weekKeys(day);
  const wr = resources.find((r) => r.id === weekResource) ?? resources[0];
  const columns: Column[] = mode === 'day'
    ? shown.map((r) => ({ key: r.id, dateKey: day, resource: r, label: r.name, sub: [r.location, r.capacity ? `${r.capacity}명` : null].filter(Boolean).join(' · ') }))
    : week.map((k) => ({ key: k, dateKey: k, resource: wr, label: dayLabel(k) }));
  const from = mode === 'day' ? day : week[0];
  const to = addDaysKey(mode === 'day' ? day : week[6], 1);
  const q = useBookingsRange(toIso(from, 0), toIso(to, 0), mode === 'week' ? wr?.id : undefined);
  const bounds = gridBounds(mode === 'day' ? shown : wr ? [wr] : []);
  const height = (bounds.end - bounds.start) * PX_PER_MIN;
  const hours = Array.from({ length: Math.floor((bounds.end - bounds.start) / 60) + 1 }, (_, i) => bounds.start + i * 60);
  const types = [...new Set(resources.map((r) => r.type))];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" aria-label="이전" onClick={() => setDay(addDaysKey(day, mode === 'day' ? -1 : -7))}><ChevronLeft /></Button>
          <Button variant="outline" size="sm" onClick={() => setDay(todayKey())}>오늘</Button>
          <Button variant="outline" size="icon-sm" aria-label="다음" onClick={() => setDay(addDaysKey(day, mode === 'day' ? 1 : 7))}><ChevronRight /></Button>
        </div>
        <span className="text-sm font-medium" aria-live="polite">{mode === 'day' ? dayLabel(day) : `${dayLabel(week[0])} – ${dayLabel(week[6])}`}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {mode === 'day' && types.length > 1 && (
            <NativeSelect aria-label="자원 종류" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as ResourceType | '')} className="h-8 w-28">
              <option value="">전체</option>
              {types.map((t) => <option key={t} value={t}>{RESOURCE_TYPE_LABEL[t]}</option>)}
            </NativeSelect>
          )}
          {mode === 'week' && (
            <NativeSelect aria-label="주간 보기 자원" value={wr?.id ?? ''} onChange={(e) => setWeekResource(e.target.value)} className="h-8 w-44">
              {resources.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </NativeSelect>
          )}
          <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
            <TabsList>
              <TabsTrigger value="day" noPanel>일</TabsTrigger>
              <TabsTrigger value="week" noPanel>주</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">빈 칸을 끌어서(모바일은 눌러서) 예약을 만드세요. 회색 구간은 예약할 수 없는 시간입니다.</p>
      {q.error && <ErrorState error={q.error} />}
      <div className="overflow-x-auto rounded-lg border border-border" role="grid" aria-label="예약 타임라인">
        <div className="flex min-w-max">
          <div className="sticky left-0 z-10 w-14 shrink-0 border-r border-border bg-background">
            <div className="h-12 border-b border-border" />
            <div className="relative" style={{ height }}>
              {hours.map((h) => (
                <span key={h} className="absolute right-1 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ top: (h - bounds.start) * PX_PER_MIN }}>{hhmm(h)}</span>
              ))}
            </div>
          </div>
          {columns.map((c) => (
            <GridColumn
              key={c.key}
              column={c}
              bounds={bounds}
              height={height}
              hours={hours}
              bookings={(q.data ?? []).filter((b) => b.resource.id === c.resource.id)}
              onCreate={onCreate}
              onOpen={onOpen}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function GridColumn({ column, bounds, height, hours, bookings, onCreate, onOpen }: {
  column: Column; bounds: { start: number; end: number }; height: number; hours: number[]; bookings: Booking[];
  onCreate: (d: BookingDraft) => void; onOpen: (b: Booking) => void;
}) {
  const r = column.resource;
  const ref = useRef<HTMLDivElement>(null);
  const pointerType = useRef<string>('mouse');
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const blocks = useMemo(() => layoutBlocks(bookings, column.dateKey, bounds, PX_PER_MIN), [bookings, column.dateKey, bounds]);
  const line = nowLine(column.dateKey, bounds, PX_PER_MIN);
  const minuteAt = (clientY: number) => yToMinute(clientY - (ref.current?.getBoundingClientRect().top ?? 0), bounds.start, PX_PER_MIN);
  const bookable = r.canBook;
  const sel = drag ? dragRange(drag.a, drag.b, bounds) : null;

  return (
    <div className="w-40 shrink-0 border-r border-border last:border-r-0 sm:w-48" role="gridcell" aria-label={`${column.label} ${column.dateKey}`}>
      <div className="flex h-12 flex-col justify-center border-b border-border px-2">
        <p className="flex items-center gap-1 truncate text-sm font-medium"><ResourceTypeIcon type={r.type} className="size-3.5 shrink-0 text-muted-foreground" />{column.label}</p>
        <p className="truncate text-[11px] text-muted-foreground">{column.sub ?? r.name}{r.requiresApproval ? ' · 승인 필요' : ''}</p>
      </div>
      <div
        ref={ref}
        className={cn('relative select-none', bookable ? 'cursor-crosshair' : 'cursor-not-allowed')}
        style={{ height, touchAction: 'pan-x pan-y' }}
        onPointerDown={(e) => {
          pointerType.current = e.pointerType;
          if (!bookable || e.pointerType !== 'mouse' || e.button !== 0 || e.target !== e.currentTarget) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const m = minuteAt(e.clientY);
          setDrag({ a: m, b: m });
        }}
        onPointerMove={(e) => drag && setDrag({ ...drag, b: minuteAt(e.clientY) })}
        onPointerUp={() => {
          if (!sel) return;
          setDrag(null);
          onCreate({ resourceId: r.id, dateKey: column.dateKey, start: sel.start, end: sel.end - sel.start < r.minDurationMin ? Math.min(bounds.end, sel.start + Math.max(60, r.minDurationMin)) : sel.end });
        }}
        onClick={(e) => {
          // 터치·펜: 누른 칸에서 기본 1시간
          if (!bookable || pointerType.current === 'mouse' || e.target !== e.currentTarget) return;
          const t = tapRange(minuteAt(e.clientY), bounds, r.minDurationMin);
          onCreate({ resourceId: r.id, dateKey: column.dateKey, ...t });
        }}
      >
        {hours.map((h) => <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-border/60" style={{ top: (h - bounds.start) * PX_PER_MIN }} />)}
        {/* 예약 불가 시간대 */}
        {r.openMinute > bounds.start && <div className="pointer-events-none absolute inset-x-0 top-0 bg-muted/70" style={{ height: (r.openMinute - bounds.start) * PX_PER_MIN }} />}
        {r.closeMinute < bounds.end && <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-muted/70" style={{ height: (bounds.end - r.closeMinute) * PX_PER_MIN }} />}
        {line != null && <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top: line }} aria-hidden />}
        {sel && (
          <div className="pointer-events-none absolute inset-x-1 z-20 rounded-md border-2 border-primary bg-primary/10 px-1.5 text-[11px] font-medium" style={{ top: (sel.start - bounds.start) * PX_PER_MIN, height: (sel.end - sel.start) * PX_PER_MIN }}>
            {hhmm(sel.start)}~{hhmm(sel.end)}
          </div>
        )}
        {blocks.map(({ item: b, top, height: h }) => (
          <button
            key={b.id}
            type="button"
            onClick={() => onOpen(b)}
            className={cn(
              'absolute inset-x-1 z-10 overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[11px] leading-tight shadow-sm',
              b.status === 'PENDING' ? 'border-dashed border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100' : b.isMine ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card',
            )}
            style={{ top, height: h }}
            title={`${b.title} · ${rangeLabel(b.startAt, b.endAt)} · ${b.organizer.name}`}
          >
            <span className="block truncate font-medium">{b.title}</span>
            <span className="block truncate opacity-80">{hhmm(Math.round((Date.parse(b.startAt) - Date.parse(toIso(column.dateKey, 0))) / 60_000))} · {b.organizer.name}{b.status === 'PENDING' ? ' · 승인 대기' : ''}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ───────────── 내 예약 ─────────────
function BookingRow({ b, onOpen, actions }: { b: Booking; onOpen: (b: Booking) => void; actions?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
      <button type="button" onClick={() => onOpen(b)} className="min-w-0 flex-1 text-left">
        <p className="truncate font-medium">{b.title}</p>
        <p className="truncate text-xs text-muted-foreground">{rangeLabel(b.startAt, b.endAt)} · {b.resource.name}{!b.isMine ? ` · 예약자 ${b.organizer.name}` : ''}{b.seriesId ? ' · 반복' : ''}</p>
      </button>
      <StatusBadge status={b.status} />
      {actions}
    </li>
  );
}

function MyBookings({ onOpen }: { onOpen: (b: Booking) => void }) {
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const q = useMyBookings(when);
  return (
    <div className="space-y-3">
      <Tabs value={when} onValueChange={(v) => setWhen(v as 'upcoming' | 'past')}>
        <TabsList>
          <TabsTrigger value="upcoming" noPanel>다가오는 예약</TabsTrigger>
          <TabsTrigger value="past" noPanel>지난 예약</TabsTrigger>
        </TabsList>
      </Tabs>
      {q.isLoading ? <LoadingRows rows={4} /> : q.error ? <ErrorState error={q.error} /> : !q.data?.length ? (
        <EmptyState icon={CalendarClock} title={when === 'upcoming' ? '다가오는 예약이 없습니다' : '지난 예약이 없습니다'} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border" aria-label="내 예약 목록">
          {q.data.map((b) => <BookingRow key={b.id} b={b} onOpen={onOpen} />)}
        </ul>
      )}
    </div>
  );
}

function Approvals({ onOpen }: { onOpen: (b: Booking) => void }) {
  const q = useApprovals(true);
  const m = useReservationMutations();
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data?.length) return <EmptyState icon={Stamp} title="승인 대기 중인 예약이 없습니다" />;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border" aria-label="승인 대기 목록">
      {q.data.map((b) => (
        <BookingRow
          key={b.id}
          b={b}
          onOpen={onOpen}
          actions={
            <div className="flex gap-1">
              <Button size="sm" variant="outline" onClick={() => onOpen(b)}>거절…</Button>
              <Button size="sm" disabled={m.decide.isPending} onClick={() => m.decide.mutate({ id: b.id, approve: true, scope: b.seriesId ? 'all' : 'this' })}>승인</Button>
            </div>
          }
        />
      ))}
    </ul>
  );
}

// ───────────── 자원 관리 ─────────────
function ResourceTable({ resources, onEdit }: { resources: Resource[]; onEdit: (r: Resource) => void }) {
  if (!resources.length) return <EmptyState icon={DoorOpen} title="등록된 자원이 없습니다" description="자원 등록 버튼으로 회의실·장비를 추가하세요." />;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border" aria-label="자원 목록">
      {resources.map((r) => (
        <li key={r.id} className={cn('flex flex-wrap items-center gap-3 px-3 py-2.5', !r.active && 'opacity-60')}>
          {r.hasPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/v1/reservations/resources/${r.id}/photo`} alt="" className="size-10 rounded-md object-cover" />
          ) : (
            <span className="flex size-10 items-center justify-center rounded-md bg-muted"><ResourceTypeIcon type={r.type} className="size-5 text-muted-foreground" /></span>
          )}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 font-medium">{r.name}<Badge variant="muted">{RESOURCE_TYPE_LABEL[r.type]}</Badge>{!r.active && <Badge variant="outline">사용 중지</Badge>}{r.requiresApproval && <Badge variant="warning">승인 필요</Badge>}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[r.location, r.capacity ? `${r.capacity}명` : null, `${hhmm(r.openMinute)}~${hhmm(r.closeMinute)}`, `${durationLabel(r.minDurationMin)}~${durationLabel(r.maxDurationMin)}`, `${r.maxAdvanceDays}일 전부터`,
                r.approvers.length ? `승인자 ${r.approvers.map((a) => a.name).join(', ')}` : null].filter(Boolean).join(' · ')}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => onEdit(r)} aria-label={`${r.name} 수정`}><Pencil />수정</Button>
        </li>
      ))}
    </ul>
  );
}
