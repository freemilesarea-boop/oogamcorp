'use client';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { useMe } from '@/lib/auth';
import { RESOURCE_TYPE_LABEL, useBookingsRange, useReservationMutations, type Booking, type Resource, type SeriesScope } from './api';
import { addDaysKey, dateKeyOf, durationLabel, findConflict, hhmm, minuteOf, parseHhmm, rangeLabel, ruleHint, toIso, todayKey } from './time-grid';

export interface BookingDraft { resourceId?: string; dateKey: string; start: number; end: number }
type Repeat = 'none' | 'DAILY' | 'WEEKLY';

/** 예약 만들기·수정 창: 참석자, 반복, 같은 날 예약 현황·규칙 미리 안내 */
export function BookingDialog({
  open, onOpenChange, resources, draft, booking,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  resources: Resource[];
  draft?: BookingDraft | null;
  /** 있으면 수정 */
  booking?: Booking | null;
}) {
  const me = useMe();
  const m = useReservationMutations();
  const bookable = resources.filter((r) => r.canBook || r.id === booking?.resource.id);
  const [resourceId, setResourceId] = useState('');
  const [title, setTitle] = useState('');
  const [dateKey, setDateKey] = useState(todayKey());
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('11:00');
  const [attendeeIds, setAttendeeIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [repeat, setRepeat] = useState<Repeat>('none');
  const [interval, setInterval] = useState('1');
  const [endMode, setEndMode] = useState<'count' | 'until'>('count');
  const [count, setCount] = useState('4');
  const [until, setUntil] = useState(addDaysKey(todayKey(), 28));
  const [scope, setScope] = useState<SeriesScope>('this');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (booking) {
      const k = dateKeyOf(booking.startAt);
      setResourceId(booking.resource.id);
      setTitle(booking.title);
      setDateKey(k);
      setStart(hhmm(minuteOf(booking.startAt, k)));
      setEnd(hhmm(minuteOf(booking.endAt, k)));
      setAttendeeIds(booking.attendees.map((a) => a.id));
      setNote(booking.note ?? '');
      setRepeat('none');
      setScope('this');
      return;
    }
    setResourceId(draft?.resourceId ?? bookable[0]?.id ?? '');
    setTitle('');
    setDateKey(draft?.dateKey ?? todayKey());
    setStart(hhmm(draft?.start ?? 600));
    setEnd(hhmm(draft?.end ?? 660));
    setAttendeeIds([]);
    setNote('');
    setRepeat('none');
    setUntil(addDaysKey(draft?.dateKey ?? todayKey(), 28));
    // 열 때만 초기화
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, booking?.id, draft]);

  const resource = bookable.find((r) => r.id === resourceId) ?? null;
  const startMin = parseHhmm(start);
  const endMin = parseHhmm(end);
  const day = useBookingsRange(toIso(dateKey, 0), toIso(addDaysKey(dateKey, 1), 0), resourceId || undefined);
  const dayBookings = useMemo(() => (day.data ?? []).filter((b) => b.resource.id === resourceId), [day.data, resourceId]);
  const startIso = startMin != null ? toIso(dateKey, startMin) : null;
  const endIso = endMin != null ? toIso(dateKey, endMin) : null;
  const conflict = startIso && endIso && resourceId ? findConflict(dayBookings, resourceId, startIso, endIso, booking?.id) : null;
  const hint = resource && startMin != null && endMin != null ? ruleHint(resource, dateKey, startMin, endMin) : null;
  const needsApproval = !!resource?.requiresApproval && !resource.approvers.some((a) => a.id === me.user.id);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!resource || !startIso || !endIso) return setError('자원과 시간을 확인하세요.');
    if (!title.trim()) return setError('제목을 입력하세요.');
    try {
      if (booking) {
        await m.update.mutateAsync({
          id: booking.id, title: title.trim(), startAt: startIso, endAt: endIso, note: note.trim() || null, attendeeIds,
          ...(booking.seriesId ? { scope } : {}),
        });
      } else {
        await m.create.mutateAsync({
          resourceId: resource.id, title: title.trim(), startAt: startIso, endAt: endIso, note: note.trim() || null, attendeeIds,
          ...(repeat !== 'none'
            ? { recurrence: { frequency: repeat, interval: Number(interval) || 1, ...(endMode === 'count' ? { count: Number(count) || 1 } : { untilDate: until }) } }
            : {}),
        });
      }
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const pending = m.create.isPending || m.update.isPending;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{booking ? '예약 수정' : '예약하기'}</DialogTitle>
          <DialogDescription>같은 자원은 같은 시간에 한 번만 예약할 수 있습니다. 시간은 한국 시간 기준입니다.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-[1fr_16rem]">
          <div className="space-y-3">
            <Field label="자원" htmlFor="bk-resource">
              <NativeSelect id="bk-resource" value={resourceId} onChange={(e) => setResourceId(e.target.value)} disabled={!!booking}>
                {bookable.length === 0 && <option value="">예약할 수 있는 자원이 없습니다</option>}
                {bookable.map((r) => (
                  <option key={r.id} value={r.id}>{`[${RESOURCE_TYPE_LABEL[r.type]}] ${r.name}${r.location ? ` · ${r.location}` : ''}${r.capacity ? ` · ${r.capacity}명` : ''}`}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="제목" htmlFor="bk-title">
              <Input id="bk-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="예: 주간 회의" autoFocus />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="날짜" htmlFor="bk-date"><Input id="bk-date" type="date" value={dateKey} onChange={(e) => e.target.value && setDateKey(e.target.value)} /></Field>
              <Field label="시작" htmlFor="bk-start"><Input id="bk-start" type="time" step={900} value={start} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label="종료" htmlFor="bk-end"><Input id="bk-end" type="time" step={900} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            </div>
            <Field label="참석자">
              <UserPicker value={attendeeIds} onChange={setAttendeeIds} exclude={[me.user.id]} placeholder="참석자 선택" />
            </Field>
            <Field label="메모" htmlFor="bk-note"><Textarea id="bk-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} /></Field>
            {!booking && (
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="반복" htmlFor="bk-repeat">
                  <NativeSelect id="bk-repeat" value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                    <option value="none">반복 안 함</option>
                    <option value="DAILY">매일</option>
                    <option value="WEEKLY">매주</option>
                  </NativeSelect>
                </Field>
                {repeat !== 'none' && (
                  <>
                    <Field label={repeat === 'DAILY' ? '간격(일)' : '간격(주)'} htmlFor="bk-interval">
                      <Input id="bk-interval" type="number" min={1} max={30} value={interval} onChange={(e) => setInterval(e.target.value)} />
                    </Field>
                    <Field label="종료" htmlFor="bk-endmode">
                      <div className="flex gap-1">
                        <NativeSelect id="bk-endmode" value={endMode} onChange={(e) => setEndMode(e.target.value as 'count' | 'until')} className="w-24">
                          <option value="count">횟수</option>
                          <option value="until">종료일</option>
                        </NativeSelect>
                        {endMode === 'count'
                          ? <Input aria-label="반복 횟수" type="number" min={1} max={200} value={count} onChange={(e) => setCount(e.target.value)} />
                          : <Input aria-label="반복 종료일" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />}
                      </div>
                    </Field>
                  </>
                )}
              </div>
            )}
            {booking?.seriesId && (
              <Field label="적용 범위" htmlFor="bk-scope">
                <NativeSelect id="bk-scope" value={scope} onChange={(e) => setScope(e.target.value as SeriesScope)}>
                  <option value="this">이 예약만</option>
                  <option value="all">이 예약과 이후 반복 전체</option>
                </NativeSelect>
              </Field>
            )}
            {error && <p className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
          </div>

          <aside className="space-y-3 rounded-lg border border-border p-3 text-sm" aria-label="예약 현황">
            {resource && (
              <div className="space-y-1 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">{resource.name}</p>
                <p>예약 가능 {hhmm(resource.openMinute)}~{hhmm(resource.closeMinute)} · {durationLabel(resource.minDurationMin)}~{durationLabel(resource.maxDurationMin)}</p>
                <p>오늘부터 {resource.maxAdvanceDays}일 이내{needsApproval ? ' · 승인 필요' : ''}</p>
              </div>
            )}
            {conflict ? (
              <p className="flex items-start gap-1.5 text-danger" role="status"><AlertTriangle className="mt-0.5 size-4 shrink-0" />이미 예약된 시간입니다 ({rangeLabel(conflict.startAt, conflict.endAt)})</p>
            ) : hint ? (
              <p className="flex items-start gap-1.5 text-warning" role="status"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{hint}</p>
            ) : resource && startIso ? (
              <p className="flex items-start gap-1.5 text-success" role="status"><CheckCircle2 className="mt-0.5 size-4 shrink-0" />예약할 수 있는 시간입니다{needsApproval ? ' (승인 후 확정)' : ''}</p>
            ) : null}
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">이날 예약</p>
              {dayBookings.length === 0 ? <p className="text-xs text-muted-foreground">예약이 없습니다.</p> : (
                <ul className="space-y-1">
                  {dayBookings.map((b) => (
                    <li key={b.id} className="flex items-center gap-1.5 text-xs">
                      <Clock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="tabular-nums">{hhmm(minuteOf(b.startAt, dateKey))}~{hhmm(minuteOf(b.endAt, dateKey))}</span>
                      <span className="truncate">{b.title} · {b.organizer.name}{b.status === 'PENDING' ? ' (승인 대기)' : ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>

          <DialogFooter className="md:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>닫기</Button>
            <Button type="submit" disabled={pending || !resource}>{booking ? '저장' : '예약하기'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
