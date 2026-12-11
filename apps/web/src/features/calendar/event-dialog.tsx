'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { format } from 'date-fns';
import { Lock, MapPin, Repeat, Trash2, TreePalm } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { UserPicker } from '@/components/admin/user-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Avatar, Checkbox, Switch } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import {
  LEAVE_TYPES, RESPONSE_LABELS, useCalendarMutations, useEvent, useResources,
  type AttendeeResponse, type CalendarEvent, type EventKind, type SeriesScope,
} from './api';
import { RESOURCE_KIND_LABEL, ResourceIcon } from './resources-dialog';
import { useScopePrompt } from './series-scope';
import { WEEKDAYS, buildRule, describeRule, parseRule, rangeLabel, type RepeatFreq } from './utils';

const FREQS: { value: RepeatFreq; label: string }[] = [
  { value: '', label: '반복 안 함' },
  { value: 'DAILY', label: '매일' },
  { value: 'WEEKDAYS', label: '평일 (월~금)' },
  { value: 'WEEKLY', label: '매주' },
  { value: 'MONTHLY', label: '매월' },
  { value: 'YEARLY', label: '매년' },
];

const schema = z
  .object({
    kind: z.enum(['EVENT', 'LEAVE']),
    leaveType: z.string(),
    title: z.string().trim().max(200),
    allDay: z.boolean(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '시작일을 입력하세요.'),
    startTime: z.string(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '종료일을 입력하세요.'),
    endTime: z.string(),
    location: z.string().max(300),
    description: z.string().max(5000),
    isPrivate: z.boolean(),
    freq: z.enum(['', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM']),
    interval: z.number().int().min(1).max(99),
    days: z.array(z.string()),
    until: z.string(),
    rawRule: z.string().max(500),
    attendeeIds: z.array(z.string()).max(200),
    resourceIds: z.array(z.string()).max(5, '한 번에 5개까지 예약할 수 있습니다.'),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'EVENT' && !v.title) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['title'], message: '제목을 입력하세요.' });
    if (!v.allDay && (!/^\d{2}:\d{2}$/.test(v.startTime) || !/^\d{2}:\d{2}$/.test(v.endTime))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endTime'], message: '시간을 입력하세요.' });
      return;
    }
    const s = v.allDay ? v.startDate : `${v.startDate}T${v.startTime}`;
    const e = v.allDay ? v.endDate : `${v.endDate}T${v.endTime}`;
    if (e < s) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: '종료는 시작 이후여야 합니다.' });
    if (v.freq === 'WEEKLY' && v.days.length === 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['days'], message: '요일을 하나 이상 고르세요.' });
    if (v.until && v.until < v.startDate) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['until'], message: '반복 종료일은 시작일 이후여야 합니다.' });
  });
type FormValues = z.infer<typeof schema>;

/** 보고 있는 회차의 시작·종료 (반복이 아니면 일정 그대로) */
export function occurrenceTimes(ev: CalendarEvent, occurrenceStart: string | null) {
  if (!occurrenceStart || !ev.recurrence) return { startAt: ev.startAt, endAt: ev.endAt };
  const dur = new Date(ev.endAt).getTime() - new Date(ev.startAt).getTime();
  return { startAt: occurrenceStart, endAt: new Date(new Date(occurrenceStart).getTime() + dur).toISOString() };
}

function defaults(ev: CalendarEvent | undefined, occ: string | null, date: Date | null, kind: EventKind): FormValues {
  if (ev) {
    const t = occurrenceTimes(ev, occ);
    const s = new Date(t.startAt);
    const e = new Date(t.endAt);
    const rep = parseRule(ev.recurrence, new Date(ev.startAt));
    return {
      kind: ev.kind ?? 'EVENT',
      leaveType: ev.leaveType ?? LEAVE_TYPES[0],
      title: ev.title,
      allDay: ev.allDay,
      startDate: ev.allDay ? t.startAt.slice(0, 10) : format(s, 'yyyy-MM-dd'),
      startTime: ev.allDay ? '09:00' : format(s, 'HH:mm'),
      endDate: ev.allDay ? t.endAt.slice(0, 10) : format(e, 'yyyy-MM-dd'),
      endTime: ev.allDay ? '10:00' : format(e, 'HH:mm'),
      location: ev.location ?? '',
      description: ev.description ?? '',
      isPrivate: ev.isPrivate,
      freq: rep.freq,
      interval: rep.interval,
      days: rep.days,
      until: rep.until,
      rawRule: rep.raw,
      attendeeIds: ev.attendees.map((a) => a.id),
      resourceIds: (ev.resources ?? []).map((r) => r.id),
    };
  }
  const d = date ?? new Date();
  const hour = date && (date.getHours() || date.getMinutes()) ? date.getHours() : 9;
  const minute = date ? date.getMinutes() : 0;
  const pad = (n: number) => String(n).padStart(2, '0');
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute + 60);
  const sameDay = end.getDate() === d.getDate();
  return {
    kind,
    leaveType: LEAVE_TYPES[0],
    title: '',
    allDay: kind === 'LEAVE',
    startDate: format(d, 'yyyy-MM-dd'),
    startTime: `${pad(hour)}:${pad(minute)}`,
    endDate: format(d, 'yyyy-MM-dd'),
    endTime: sameDay ? format(end, 'HH:mm') : '23:59',
    location: '',
    description: '',
    isPrivate: false,
    freq: '',
    interval: 1,
    days: [WEEKDAYS[d.getDay()].code],
    until: '',
    rawRule: '',
    attendeeIds: [],
    resourceIds: [],
  };
}

function toPayload(v: FormValues) {
  const leave = v.kind === 'LEAVE';
  return {
    kind: v.kind,
    leaveType: leave ? v.leaveType : null,
    title: v.title.trim(),
    allDay: v.allDay,
    startAt: v.allDay ? v.startDate : new Date(`${v.startDate}T${v.startTime}`).toISOString(),
    endAt: v.allDay ? v.endDate : new Date(`${v.endDate}T${v.endTime}`).toISOString(),
    location: leave ? null : v.location.trim() || null,
    description: v.description.trim() || null,
    isPrivate: leave ? false : v.isPrivate,
    recurrence: buildRule({ freq: v.freq, interval: v.interval, days: v.days, until: v.until, raw: v.rawRule }, v.allDay),
    attendeeIds: leave ? [] : v.attendeeIds,
    resourceIds: leave ? [] : v.resourceIds,
  };
}

const RESPONSE_VARIANT: Record<AttendeeResponse, 'success' | 'danger' | 'warning' | 'muted'> = { ACCEPTED: 'success', DECLINED: 'danger', TENTATIVE: 'warning', PENDING: 'muted' };

/** 일정 상세/생성/편집. 작성자만 편집, 참석자는 응답. 반복 일정은 회차(occurrenceStart) 기준 */
export function EventDialog({ open, eventId, occurrenceStart, initialDate, initialKind = 'EVENT', canWrite, onClose }: {
  open: boolean;
  eventId: string | null;
  occurrenceStart: string | null;
  initialDate: Date | null;
  initialKind?: EventKind;
  canWrite: boolean;
  onClose: () => void;
}) {
  const ev = useEvent(eventId);
  const m = useCalendarMutations();
  const resources = useResources();
  const [scopeDialog, askScope] = useScopePrompt();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults(undefined, null, initialDate, initialKind) });
  const { register, handleSubmit, control, watch, reset, setValue, formState: { errors } } = form;

  useEffect(() => {
    if (open) reset(defaults(eventId ? ev.data : undefined, occurrenceStart, initialDate, initialKind));
  }, [open, eventId, ev.data, occurrenceStart, initialDate, initialKind, reset]);

  const kind = watch('kind');
  const allDay = watch('allDay');
  const freq = watch('freq');
  const days = watch('days');
  const isLeave = kind === 'LEAVE';
  const event = eventId ? ev.data : undefined;
  const editable = eventId ? !!event?.canEdit && canWrite : canWrite;
  const occ = event?.recurrence ? occurrenceStart : null;
  const shown = useMemo(() => (event ? { ...event, ...occurrenceTimes(event, occ) } : undefined), [event, occ]);
  const bookable = resources.data ?? [];

  const onSubmit = handleSubmit(async (v) => {
    const body = toPayload(v);
    if (!eventId) {
      await m.create.mutateAsync(body);
      return onClose();
    }
    let scope: SeriesScope | undefined;
    if (event?.recurrence && occ) {
      const s = await askScope('edit');
      if (!s) return;
      scope = s;
    }
    const patch: Record<string, unknown> = { ...body };
    // 반복 규칙을 바꾸지 않았으면 보내지 않는다 (빠진 회차 목록 유지)
    if ((body.recurrence ?? null) === (event?.recurrence ?? null)) delete patch.recurrence;
    if (scope === 'this') delete patch.recurrence;
    await m.update.mutateAsync({ id: eventId, ...patch, ...(scope ? { scope, occurrenceStart: occ } : {}) });
    onClose();
  });

  const remove = async () => {
    if (!eventId || !event) return;
    let scope: SeriesScope | undefined;
    if (event.recurrence && occ) {
      const s = await askScope('delete');
      if (!s) return;
      scope = s;
    } else if (!window.confirm(event.recurrence ? '반복 일정 전체를 삭제할까요? 참석자에게 취소 알림이 전송됩니다.' : '이 일정을 삭제할까요? 참석자에게 취소 알림이 전송됩니다.')) {
      return;
    }
    m.remove.mutate({ id: eventId, scope, occurrenceStart: occ }, { onSuccess: onClose });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{eventId ? (editable ? (isLeave ? '휴가·부재 편집' : '일정 편집') : event?.title ?? '일정') : isLeave ? '휴가·부재 등록' : '새 일정'}</DialogTitle>
          <DialogDescription>
            {shown ? rangeLabel(shown) : isLeave ? '모든 구성원의 캘린더에 표시됩니다. 사유(메모)는 본인만 볼 수 있습니다.' : '참석자에게 알림이 전송됩니다.'}
          </DialogDescription>
        </DialogHeader>

        {eventId && ev.isError && <p className="text-sm text-muted-foreground">일정을 찾을 수 없거나 볼 권한이 없습니다.</p>}

        {event && !editable && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              {event.kind === 'LEAVE' && <Badge variant="success"><TreePalm className="size-3" />{event.leaveType ?? '휴가'}</Badge>}
              {event.isPrivate && <Badge variant="muted"><Lock className="size-3" />비공개</Badge>}
              {event.recurrence && <Badge variant="muted"><Repeat className="size-3" />{describeRule(event.recurrence, new Date(event.startAt))}</Badge>}
            </div>
            {event.location && <p className="flex items-center gap-1.5"><MapPin className="size-4 text-muted-foreground" />{event.location}</p>}
            {(event.resources ?? []).length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {event.resources!.map((r) => <li key={r.id}><Badge variant="outline"><ResourceIcon kind={r.kind} className="size-3" />{r.name}</Badge></li>)}
              </ul>
            )}
            {event.description && <p className="whitespace-pre-wrap">{event.description}</p>}
          </div>
        )}

        {event && event.attendees.length > 0 && (
          <section aria-labelledby="attendees-h" className="space-y-2">
            <h3 id="attendees-h" className="text-sm font-medium">참석자 {event.attendees.length}명</h3>
            <ul className="flex flex-wrap gap-2">
              {event.attendees.map((a) => (
                <li key={a.id} className="flex items-center gap-1.5 rounded-full border border-border py-0.5 pl-0.5 pr-2 text-xs">
                  <Avatar name={a.name} src={a.avatarUrl} className="size-5" />
                  {a.name}
                  <Badge variant={RESPONSE_VARIANT[a.response]}>{RESPONSE_LABELS[a.response]}</Badge>
                </li>
              ))}
            </ul>
          </section>
        )}

        {event && event.myResponse && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-3 text-sm">
            <span className="mr-1">참석하시나요?</span>
            {(['ACCEPTED', 'TENTATIVE', 'DECLINED'] as const).map((r) => (
              <Button key={r} size="sm" variant={event.myResponse === r ? 'default' : 'outline'} loading={m.respond.isPending && m.respond.variables?.response === r} onClick={() => m.respond.mutate({ id: event.id, response: r }, { onSuccess: () => void ev.refetch() })}>
                {RESPONSE_LABELS[r]}
              </Button>
            ))}
          </div>
        )}

        {editable && (!eventId || event) && (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="inline-flex rounded-lg bg-muted p-1" role="group" aria-label="일정 종류">
              {(['EVENT', 'LEAVE'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => {
                    setValue('kind', k);
                    if (k === 'LEAVE' && !eventId) setValue('allDay', true);
                  }}
                  className={cn('rounded-md px-3 py-1 text-[13px] font-medium', kind === k ? 'bg-background shadow-sm' : 'text-muted-foreground')}
                >
                  {k === 'EVENT' ? '일정' : '휴가·부재'}
                </button>
              ))}
            </div>

            {isLeave ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="종류" htmlFor="ev-leave">
                  <NativeSelect id="ev-leave" {...register('leaveType')}>
                    {LEAVE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </NativeSelect>
                </Field>
                <Field label="제목" htmlFor="ev-title" hint="비워 두면 '이름 + 종류'로 표시됩니다.">
                  <Input id="ev-title" {...register('title')} maxLength={200} />
                </Field>
              </div>
            ) : (
              <Field label="제목" htmlFor="ev-title" error={errors.title?.message}>
                <Input id="ev-title" {...register('title')} maxLength={200} autoFocus />
              </Field>
            )}

            <label className="flex items-center gap-2 text-sm">
              <Controller control={control} name="allDay" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="종일" />} />
              종일
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="시작" htmlFor="ev-sd" error={errors.startDate?.message}>
                <div className="flex gap-2">
                  <Input id="ev-sd" type="date" {...register('startDate')} />
                  {!allDay && <Input type="time" aria-label="시작 시간" {...register('startTime')} className="w-32" />}
                </div>
              </Field>
              <Field label="종료" htmlFor="ev-ed" error={errors.endDate?.message ?? errors.endTime?.message}>
                <div className="flex gap-2">
                  <Input id="ev-ed" type="date" {...register('endDate')} />
                  {!allDay && <Input type="time" aria-label="종료 시간" {...register('endTime')} className="w-32" />}
                </div>
              </Field>
            </div>

            {/* 반복 */}
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
                <Field label="반복" htmlFor="ev-freq">
                  <NativeSelect id="ev-freq" {...register('freq')}>
                    {FREQS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    {freq === 'CUSTOM' && <option value="CUSTOM">사용자 정의 ({watch('rawRule')})</option>}
                  </NativeSelect>
                </Field>
                {(freq === 'DAILY' || freq === 'WEEKLY' || freq === 'MONTHLY') && (
                  <Field label="간격" htmlFor="ev-int">
                    <div className="flex items-center gap-1.5 text-sm">
                      <Input id="ev-int" type="number" min={1} max={99} className="w-16" {...register('interval', { valueAsNumber: true })} />
                      {freq === 'DAILY' ? '일마다' : freq === 'WEEKLY' ? '주마다' : '개월마다'}
                    </div>
                  </Field>
                )}
                {freq && (
                  <Field label="종료일" htmlFor="ev-until" hint="비워 두면 계속 반복" error={errors.until?.message}>
                    <Input id="ev-until" type="date" {...register('until')} />
                  </Field>
                )}
              </div>
              {freq === 'WEEKLY' && (
                <div role="group" aria-label="반복 요일" className="flex flex-wrap gap-1">
                  {WEEKDAYS.map((d) => {
                    const on = days.includes(d.code);
                    return (
                      <button
                        key={d.code}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setValue('days', on ? days.filter((x) => x !== d.code) : [...days, d.code], { shouldValidate: true })}
                        className={cn('size-8 rounded-full border text-xs', on ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted')}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                  {errors.days && <p className="w-full text-xs text-danger">{errors.days.message}</p>}
                </div>
              )}
            </div>

            {!isLeave && (
              <>
                <Field label="참석자" hint="초대된 사람에게 알림이 전송됩니다.">
                  <Controller control={control} name="attendeeIds" render={({ field }) => <UserPicker value={field.value} onChange={field.onChange} placeholder="참석자 선택" />} />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="장소" htmlFor="ev-loc"><Input id="ev-loc" {...register('location')} maxLength={300} /></Field>
                  {bookable.length > 0 && (
                    <Field label="회의실·장비 예약" error={errors.resourceIds?.message}>
                      <Controller
                        control={control}
                        name="resourceIds"
                        render={({ field }) => (
                          <div className="flex flex-wrap gap-1.5">
                            {bookable.map((r) => {
                              const on = field.value.includes(r.id);
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  aria-pressed={on}
                                  title={`${RESOURCE_KIND_LABEL[r.kind]}${r.location ? ` · ${r.location}` : ''}${r.capacity ? ` · ${r.capacity}명` : ''}`}
                                  onClick={() => field.onChange(on ? field.value.filter((x) => x !== r.id) : [...field.value, r.id])}
                                  className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs', on ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted')}
                                >
                                  <ResourceIcon kind={r.kind} className="size-3.5" />{r.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      />
                    </Field>
                  )}
                </div>
              </>
            )}
            <Field label={isLeave ? '메모 (본인만 보기)' : '설명'} htmlFor="ev-desc"><Textarea id="ev-desc" rows={3} {...register('description')} maxLength={5000} /></Field>
            {!isLeave && (
              <label className="flex items-center gap-2 text-sm">
                <Controller control={control} name="isPrivate" render={({ field }) => <Checkbox checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />} />
                비공개 (작성자와 참석자만 볼 수 있음)
              </label>
            )}
            <DialogFooter className="sm:justify-between">
              {eventId ? (
                <Button type="button" variant="ghost" className="text-danger" loading={m.remove.isPending} onClick={() => void remove()}><Trash2 />삭제</Button>
              ) : <span />}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onClose}>취소</Button>
                <Button type="submit" loading={m.create.isPending || m.update.isPending}>{eventId ? '저장' : isLeave ? '등록' : '만들기'}</Button>
              </div>
            </DialogFooter>
          </form>
        )}
        {scopeDialog}
      </DialogContent>
    </Dialog>
  );
}
