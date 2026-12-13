'use client';
import { Check, MapPin, Pencil, Repeat, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Avatar } from '@/components/ui/misc';
import { STATUS_LABEL, useReservationMutations, type Booking, type BookingStatus, type SeriesScope } from './api';
import { rangeLabel } from './time-grid';

export const STATUS_VARIANT: Record<BookingStatus, 'success' | 'warning' | 'danger' | 'muted'> = { CONFIRMED: 'success', PENDING: 'warning', REJECTED: 'danger', CANCELED: 'muted' };

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** 예약 상세: 수정·취소(관리자는 사유 필수)·승인/거절 */
export function BookingDetailDialog({ booking, onClose, onEdit }: { booking: Booking | null; onClose: () => void; onEdit: (b: Booking) => void }) {
  const m = useReservationMutations();
  const [mode, setMode] = useState<'view' | 'cancel' | 'reject'>('view');
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState<SeriesScope>('this');
  useEffect(() => {
    setMode('view');
    setReason('');
    setScope('this');
  }, [booking?.id]);
  if (!booking) return null;
  const b = booking;
  // 다른 사람의 예약이나 시작한 예약을 관리자가 취소할 때는 사유 필수
  const adminCancel = !b.isMine || !b.canEdit;
  const done = () => onClose();

  return (
    <Dialog open={!!booking} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{b.title} <StatusBadge status={b.status} /></DialogTitle>
          <DialogDescription>{rangeLabel(b.startAt, b.endAt)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <p className="flex items-center gap-1.5"><MapPin className="size-4 text-muted-foreground" aria-hidden />{b.resource.name}{b.resource.location ? ` · ${b.resource.location}` : ''}</p>
          {b.seriesId && <p className="flex items-center gap-1.5 text-muted-foreground"><Repeat className="size-4" aria-hidden />반복 예약{b.detached ? ' (이 회차는 따로 수정됨)' : ''}</p>}
          <p className="flex items-center gap-1.5"><Avatar name={b.organizer.name} src={b.organizer.avatarUrl} className="size-5" />예약자 {b.organizer.name}</p>
          {b.attendees.length > 0 && (
            <p className="flex items-start gap-1.5"><Users className="mt-0.5 size-4 text-muted-foreground" aria-hidden />{b.attendees.map((a) => a.name).join(', ')}</p>
          )}
          {b.note && <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2">{b.note}</p>}
          {b.decisionNote && <p className="text-muted-foreground">승인자 메모: {b.decisionNote}</p>}
          {b.cancelReason && <p className="text-muted-foreground">취소 사유: {b.cancelReason}</p>}
        </div>

        {mode !== 'view' && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            {b.seriesId && (
              <Field label="적용 범위" htmlFor="bd-scope">
                <NativeSelect id="bd-scope" value={scope} onChange={(e) => setScope(e.target.value as SeriesScope)}>
                  <option value="this">이 예약만</option>
                  <option value="all">{mode === 'cancel' ? '이 예약과 이후 반복 전체' : '승인 대기 중인 반복 전체'}</option>
                </NativeSelect>
              </Field>
            )}
            <Field label={mode === 'cancel' ? (adminCancel ? '취소 사유 (필수)' : '취소 사유 (선택)') : '거절 사유'} htmlFor="bd-reason">
              <Input id="bd-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setMode('view')}>돌아가기</Button>
              {mode === 'cancel' ? (
                <Button variant="danger" size="sm" disabled={m.cancel.isPending || (adminCancel && !reason.trim())}
                  onClick={() => m.cancel.mutate({ id: b.id, scope, reason: reason.trim() || null }, { onSuccess: done })}>예약 취소</Button>
              ) : (
                <Button variant="danger" size="sm" disabled={m.decide.isPending}
                  onClick={() => m.decide.mutate({ id: b.id, approve: false, scope, note: reason.trim() || null }, { onSuccess: done })}>거절</Button>
              )}
            </div>
          </div>
        )}

        {mode === 'view' && (
          <DialogFooter>
            {b.canDecide && (
              <>
                <Button variant="outline" onClick={() => setMode('reject')}><X />거절</Button>
                <Button onClick={() => m.decide.mutate({ id: b.id, approve: true, scope: b.seriesId ? 'all' : 'this' }, { onSuccess: done })} disabled={m.decide.isPending}><Check />승인</Button>
              </>
            )}
            {b.canCancel && <Button variant="outline" onClick={() => setMode('cancel')}>예약 취소</Button>}
            {b.canEdit && <Button variant="outline" onClick={() => onEdit(b)}><Pencil />수정</Button>}
            <Button variant="ghost" onClick={onClose}>닫기</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
