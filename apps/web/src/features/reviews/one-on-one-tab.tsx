'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { kstToday } from './review-utils';
import type { OneOnOne, Partner } from './types';

const onErr = (e: unknown) => toast.error((e as Error).message);

/** 1:1 미팅 노트 — 매니저와 직속 팀원 두 사람만 볼 수 있다 */
export function OneOnOneTab() {
  const qc = useQueryClient();
  const sp = useSearchParams();
  const partners = useQuery({ queryKey: ['reviews', 'partners'], queryFn: () => apiGet<Partner[]>('/reviews/one-on-ones/partners') });
  const meetings = useQuery({ queryKey: ['reviews', 'one-on-ones'], queryFn: () => apiGet<OneOnOne[]>('/reviews/one-on-ones') });
  const [selected, setSelected] = useState<string | null>(sp.get('id'));
  const [partnerId, setPartnerId] = useState('');
  const [date, setDate] = useState(kstToday());
  useEffect(() => { if (!partnerId && partners.data?.length) setPartnerId(partners.data[0].id); }, [partners.data, partnerId]);
  const create = useMutation({
    mutationFn: () => apiPost<OneOnOne>('/reviews/one-on-ones', { partnerId, meetingDate: date }),
    onSuccess: (m) => { toast.success('1:1 을 만들었습니다.'); qc.invalidateQueries({ queryKey: ['reviews', 'one-on-ones'] }); setSelected(m.id); },
    onError: onErr,
  });
  const current = meetings.data?.find((m) => m.id === selected) ?? meetings.data?.[0];

  return (
    <div className="space-y-4">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3.5" />1:1 노트는 매니저와 팀원 두 사람만 볼 수 있습니다. 인사 담당자·관리자도 열람할 수 없습니다.</p>
      {partners.data && partners.data.length > 0 ? (
        <form className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="상대" htmlFor="ooo-partner">
            <NativeSelect id="ooo-partner" value={partnerId} onChange={(e) => setPartnerId(e.target.value)} className="min-w-44">
              {partners.data.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role === 'MANAGER' ? '내 매니저' : '팀원'})</option>)}
            </NativeSelect>
          </Field>
          <Field label="미팅 날짜" htmlFor="ooo-date"><Input id="ooo-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Button type="submit" loading={create.isPending} disabled={!partnerId}><Plus />새 1:1</Button>
        </form>
      ) : partners.data ? (
        <p className="text-sm text-muted-foreground">1:1 을 만들 수 있는 매니저·팀원이 없습니다. (부서장 지정 기준)</p>
      ) : null}

      {meetings.error ? <ErrorState error={meetings.error} /> : !meetings.data ? <LoadingRows rows={3} /> : meetings.data.length === 0 ? (
        <EmptyState title="아직 1:1 기록이 없습니다" />
      ) : (
        <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
          <ul className="space-y-1">
            {meetings.data.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => setSelected(m.id)}
                  className={cn('w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted', current?.id === m.id && 'bg-muted font-medium')}
                >
                  <span className="block">{m.partner.name}</span>
                  <span className="text-xs text-muted-foreground">{formatDate(m.meetingDate)}</span>
                </button>
              </li>
            ))}
          </ul>
          {current && <MeetingEditor key={current.id} meeting={current} />}
        </div>
      )}
    </div>
  );
}

function MeetingEditor({ meeting }: { meeting: OneOnOne }) {
  const qc = useQueryClient();
  const [agenda, setAgenda] = useState(meeting.agenda);
  const [notes, setNotes] = useState(meeting.notes);
  const [dirty, setDirty] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useMutation({
    mutationFn: () => apiPatch<OneOnOne>(`/reviews/one-on-ones/${meeting.id}`, { agenda, notes }),
    onSuccess: () => { setDirty(false); qc.invalidateQueries({ queryKey: ['reviews', 'one-on-ones'] }); },
    onError: onErr,
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/reviews/one-on-ones/${meeting.id}`),
    onSuccess: () => { toast.success('삭제했습니다.'); qc.invalidateQueries({ queryKey: ['reviews', 'one-on-ones'] }); },
    onError: onErr,
  });
  useEffect(() => {
    if (!dirty) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save.mutate(), 1200);
    return () => { if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agenda, notes, dirty]);
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{meeting.manager.name} ↔ {meeting.report.name}</p>
        <Badge variant="muted">{formatDate(meeting.meetingDate)}</Badge>
        <span className="ml-auto text-xs text-muted-foreground" aria-live="polite">{save.isPending ? '저장 중…' : dirty ? '변경 사항 있음' : meeting.updatedBy ? `${meeting.updatedBy} 님이 마지막 수정` : ''}</span>
        <Button size="icon-sm" variant="ghost" aria-label="1:1 삭제" onClick={() => window.confirm('이 1:1 기록을 삭제할까요?') && remove.mutate()}><Trash2 /></Button>
      </div>
      <Field label="함께 정할 안건" htmlFor="ooo-agenda">
        <Textarea id="ooo-agenda" rows={5} maxLength={10000} value={agenda} onChange={(e) => { setAgenda(e.target.value); setDirty(true); }} placeholder="- 이번 주 진행 상황&#10;- 막힌 점&#10;- 커리어·성장" />
      </Field>
      <Field label="미팅 노트" htmlFor="ooo-notes">
        <Textarea id="ooo-notes" rows={8} maxLength={20000} value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} placeholder="합의한 내용, 다음 할 일" />
      </Field>
    </Card>
  );
}
