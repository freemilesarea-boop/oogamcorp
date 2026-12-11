'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, MapPin, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Spinner } from '@/components/ui/misc';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import type { CalendarEvent } from './api';
import { rangeLabel } from './utils';

// ───────────── API ─────────────

interface Feed { url: string | null; createdAt: string | null; lastAccessedAt: string | null }
export interface ExternalCalendar { id: string; name: string; color: string; urlHint: string; fetchedAt: string | null; lastError: string | null; createdAt: string }
interface ExternalOccurrence { id: string; uid: string; title: string; description: string | null; location: string | null; startAt: string; endAt: string; allDay: boolean }

/** 화면 표시용: 외부 일정을 CalendarEvent 모양으로 (읽기 전용) */
export type DisplayEvent = CalendarEvent & { external?: { calendarId: string; name: string; color: string } };

const KEY = ['calendar', 'google'] as const;

export function useExternalCalendars() {
  return useQuery({ queryKey: [...KEY, 'list'], queryFn: () => apiGet<ExternalCalendar[]>('/calendar/external') });
}

export function useExternalEvents(from: Date, to: Date, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'events', from.toISOString(), to.toISOString()],
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
    queryFn: () => apiGet<{ calendars: (ExternalCalendar & { events: ExternalOccurrence[] })[] }>('/calendar/external/events', { from: from.toISOString(), to: to.toISOString() }),
    select: (d) => ({
      errors: d.calendars.filter((c) => c.lastError).map((c) => ({ name: c.name, error: c.lastError! })),
      events: d.calendars.flatMap((c) =>
        c.events.map<DisplayEvent>((e) => ({
          id: `ext:${e.id}`,
          title: e.title,
          description: e.description,
          location: e.location,
          startAt: e.startAt,
          endAt: e.endAt,
          allDay: e.allDay,
          isPrivate: false,
          projectId: null,
          departmentId: null,
          recurrence: null,
          createdById: '',
          attendees: [],
          myResponse: null,
          canEdit: false,
          external: { calendarId: c.id, name: c.name, color: c.color },
        })),
      ),
    }),
  });
}

function useGoogleMutations() {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: KEY });
  const onError = (e: Error) => toast.error(e.message);
  return {
    rotateFeed: useMutation({ mutationFn: () => apiPost<Feed>('/calendar/feed'), onSuccess: (d) => qc.setQueryData([...KEY, 'feed'], d), onError }),
    deleteFeed: useMutation({ mutationFn: () => apiDelete('/calendar/feed'), onSuccess: () => qc.setQueryData([...KEY, 'feed'], { url: null, createdAt: null, lastAccessedAt: null }), onError }),
    add: useMutation({
      mutationFn: (v: { name: string; url: string }) => apiPost<ExternalCalendar>('/calendar/external', v),
      onSuccess: () => {
        toast.success('구글 캘린더를 연결했습니다.');
        invalidate();
      },
      onError,
    }),
    rename: useMutation({ mutationFn: (v: { id: string; name?: string; color?: string }) => apiPatch(`/calendar/external/${v.id}`, { name: v.name, color: v.color }), onSuccess: invalidate, onError }),
    refresh: useMutation({
      mutationFn: (id: string) => apiPost<ExternalCalendar>(`/calendar/external/${id}/refresh`),
      onSuccess: (d) => {
        if (d.lastError) toast.error(`새로고침 실패: ${d.lastError}`);
        else toast.success('최신 일정으로 새로고침했습니다.');
        invalidate();
      },
      onError,
    }),
    remove: useMutation({ mutationFn: (id: string) => apiDelete(`/calendar/external/${id}`), onSuccess: invalidate, onError }),
  };
}


// ───────────── 구글 계정 연결 (양방향) ─────────────

interface GoogleLinkStatus { configured: boolean; connected: boolean; email: string | null; lastSyncedAt: string | null; lastError: string | null }
interface SyncResult { pulled: number; pushed: number; deleted: number; skipped?: boolean }

export function useGoogleLink() {
  return useQuery({ queryKey: [...KEY, 'link'], staleTime: 60_000, queryFn: () => apiGet<GoogleLinkStatus>('/calendar/google/status') });
}

function useGoogleLinkMutations() {
  const qc = useQueryClient();
  const onError = (e: Error) => toast.error(e.message);
  return {
    connect: useMutation({
      mutationFn: () => apiPost<{ url: string }>('/calendar/google/connect'),
      onSuccess: (d) => { window.location.href = d.url; },
      onError,
    }),
    sync: useMutation({
      mutationFn: () => apiPost<SyncResult>('/calendar/google/sync?force=true'),
      onSuccess: (d) => {
        toast.success(`동기화했습니다. 가져옴 ${d.pulled} · 보냄 ${d.pushed}`);
        qc.invalidateQueries({ queryKey: ['calendar'] });
      },
      onError: (e: Error) => {
        toast.error(e.message);
        qc.invalidateQueries({ queryKey: [...KEY, 'link'] });
      },
    }),
    disconnect: useMutation({
      mutationFn: () => apiDelete('/calendar/google'),
      onSuccess: () => {
        toast.success('구글 계정 연결을 해제했습니다. 이미 구글에 보낸 일정은 구글 캘린더에서 직접 지워 주세요.');
        qc.invalidateQueries({ queryKey: [...KEY, 'link'] });
      },
      onError,
    }),
  };
}

/** 캘린더를 열 때 한 번 조용히 동기화(서버가 1분 안의 반복 요청은 건너뜀) */
export function useGoogleAutoSync() {
  const link = useGoogleLink();
  const qc = useQueryClient();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !link.data?.connected) return;
    done.current = true;
    apiPost<SyncResult>('/calendar/google/sync')
      .then((r) => {
        if (!r.skipped && r.pulled > 0) qc.invalidateQueries({ queryKey: ['calendar', 'events'] });
        qc.invalidateQueries({ queryKey: [...KEY, 'link'] });
      })
      .catch(() => qc.invalidateQueries({ queryKey: [...KEY, 'link'] }));
  }, [link.data?.connected, qc]);
  return link;
}

function GoogleAccountSection({ hasIcs }: { hasIcs: boolean }) {
  const link = useGoogleLink();
  const m = useGoogleLinkMutations();
  const d = link.data;
  return (
    <section aria-labelledby="g-acc" className="space-y-3">
      <h3 id="g-acc" className="font-semibold">구글 계정으로 연결 (양방향, 추천)</h3>
      <p className="text-muted-foreground">
        오감에서 만든 내 일정과 초대받은 일정이 구글 캘린더에 바로 들어가고, 구글에서 고친 내용도 오감에 반영됩니다. 구글에서 새로 만든 일정은 오감에 <b>비공개</b> 일정으로 들어옵니다.
      </p>
      {link.isLoading ? (
        <Spinner />
      ) : !d?.configured ? (
        <p className="text-xs text-muted-foreground">아직 회사에서 구글 연동을 설정하지 않았습니다. 아래 ①·② 방식을 이용해 주세요.</p>
      ) : d.connected ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">연결됨</Badge>
            <span className="font-medium">{d.email}</span>
          </div>
          <p className="text-xs text-muted-foreground">마지막 동기화 {fmt(d.lastSyncedAt)}</p>
          {d.lastError && <p className="text-xs text-red-700 dark:text-red-300">{d.lastError}</p>}
          {hasIcs && <p className="text-xs text-amber-700 dark:text-amber-300">아래 ②에 같은 구글 캘린더를 주소로도 연결해 두었다면 일정이 두 번 보입니다. ② 연결은 해제해 주세요.</p>}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={m.sync.isPending} onClick={() => m.sync.mutate()}>
              {m.sync.isPending ? <Spinner /> : <RefreshCw />}지금 동기화
            </Button>
            <Button size="sm" variant="ghost" disabled={m.disconnect.isPending} onClick={() => confirm('구글 계정 연결을 해제할까요? 오감 일정은 그대로 남습니다.') && m.disconnect.mutate()}>
              <Trash2 />연결 해제
            </Button>
          </div>
        </div>
      ) : (
        <Button size="sm" disabled={m.connect.isPending} onClick={() => m.connect.mutate()}>
          {m.connect.isPending ? <Spinner /> : null}구글 계정 연결
        </Button>
      )}
    </section>
  );
}

const COLORS = ['#4285f4', '#0f9d58', '#f4b400', '#db4437', '#8e24aa', '#616161'];
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check /> : <Copy />}
      {done ? '복사됨' : '복사'}
    </Button>
  );
}

// ───────────── 연결 대화상자 ─────────────

export function GoogleSyncDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const feed = useQuery({ queryKey: [...KEY, 'feed'], enabled: open, queryFn: () => apiGet<Feed>('/calendar/feed') });
  const list = useExternalCalendars();
  const m = useGoogleMutations();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>구글 캘린더 연결</DialogTitle>
          <DialogDescription>내 일정만 연결됩니다. 다른 직원은 내 구글 일정을 볼 수 없습니다.</DialogDescription>
        </DialogHeader>

        <div className="space-y-6 text-sm">
          <GoogleAccountSection hasIcs={(list.data?.length ?? 0) > 0} />

          <hr className="border-border" />

          <section aria-labelledby="g-out" className="space-y-3">
            <h3 id="g-out" className="font-semibold">① 오감 일정 → 구글 캘린더에 보이게</h3>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>아래 &lsquo;내 구독 주소&rsquo;를 복사합니다.</li>
              <li>
                컴퓨터에서 구글 캘린더 → 왼쪽 &lsquo;다른 캘린더&rsquo; 옆 <b>+</b> → <b>URL로 추가</b>에 붙여 넣습니다.{' '}
                <a className="inline-flex items-center gap-0.5 underline underline-offset-2" href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl" target="_blank" rel="noopener noreferrer">
                  바로 열기<ExternalLink className="size-3" />
                </a>
              </li>
              <li>구글은 몇 시간에 한 번씩 새로 가져가므로, 새 일정이 구글에 보이기까지 시간이 걸릴 수 있습니다.</li>
            </ol>
            {feed.isLoading ? (
              <Spinner />
            ) : feed.data?.url ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Input readOnly value={feed.data.url} aria-label="내 구독 주소" onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
                  <CopyButton text={feed.data.url} />
                </div>
                <p className="text-xs text-muted-foreground">
                  이 주소를 아는 사람은 내 일정을 볼 수 있습니다. 남에게 보내지 마세요. 유출이 걱정되면 재발급하세요(이전 주소는 바로 끊깁니다).
                  {feed.data.lastAccessedAt && ` 마지막으로 가져간 시각: ${fmt(feed.data.lastAccessedAt)}`}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={m.rotateFeed.isPending} onClick={() => confirm('주소를 재발급할까요? 구글 캘린더에 등록한 이전 주소는 더 이상 동작하지 않습니다.') && m.rotateFeed.mutate()}>
                    <RefreshCw />재발급
                  </Button>
                  <Button size="sm" variant="ghost" disabled={m.deleteFeed.isPending} onClick={() => confirm('구독 주소를 끊을까요?') && m.deleteFeed.mutate()}>
                    <Trash2 />끊기
                  </Button>
                </div>
              </div>
            ) : (
              <Button size="sm" disabled={m.rotateFeed.isPending} onClick={() => m.rotateFeed.mutate()}>내 구독 주소 만들기</Button>
            )}
          </section>

          <hr className="border-border" />

          <section aria-labelledby="g-in" className="space-y-3">
            <h3 id="g-in" className="font-semibold">② 구글 캘린더 일정 → 오감 캘린더에 보이게 (나에게만, 읽기 전용)</h3>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>
                컴퓨터에서 구글 캘린더 → 오른쪽 위 톱니바퀴 → <b>설정</b> → 왼쪽 &lsquo;내 캘린더의 설정&rsquo;에서 캘린더 선택.{' '}
                <a className="inline-flex items-center gap-0.5 underline underline-offset-2" href="https://calendar.google.com/calendar/u/0/r/settings" target="_blank" rel="noopener noreferrer">
                  설정 열기<ExternalLink className="size-3" />
                </a>
              </li>
              <li>&lsquo;캘린더 통합&rsquo; 아래 <b>iCal 형식의 비공개 주소</b>를 복사해 아래에 붙여 넣습니다.</li>
            </ol>
            <form
              className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                m.add.mutate({ name: name || '구글 캘린더', url }, { onSuccess: () => { setName(''); setUrl(''); } });
              }}
            >
              <Field label="이름" htmlFor="g-name"><Input id="g-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="개인 구글" maxLength={100} /></Field>
              <Field label="비공개 주소(iCal 형식)" htmlFor="g-url">
                <Input id="g-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" className="font-mono text-xs" required />
              </Field>
              <Button type="submit" disabled={!url.trim() || m.add.isPending}>{m.add.isPending ? <Spinner /> : null}연결</Button>
            </form>
            <p className="text-xs text-muted-foreground">비공개 주소는 암호화해 저장하며 화면에 다시 표시하지 않습니다. 오감 캘린더에서는 15분마다 새로 가져옵니다.</p>

            {(list.data?.length ?? 0) > 0 && (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {list.data!.map((c) => (
                  <li key={c.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="size-3 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden />
                        <span className="truncate font-medium">{c.name}</span>
                        {c.lastError && <Badge variant="outline" className="border-red-300 text-red-700 dark:text-red-300">오류</Badge>}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">{c.urlHint} · 마지막 가져온 시각 {fmt(c.fetchedAt)}</p>
                      {c.lastError && <p className="mt-0.5 text-xs text-red-700 dark:text-red-300">{c.lastError}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {COLORS.map((col) => (
                        <button key={col} type="button" aria-label={`색상 ${col}`} aria-pressed={c.color === col} onClick={() => m.rename.mutate({ id: c.id, color: col })} className="size-5 rounded-full ring-offset-2 ring-offset-background aria-pressed:ring-2 aria-pressed:ring-foreground" style={{ background: col }} />
                      ))}
                      <Button size="icon-sm" variant="ghost" aria-label="지금 새로고침" disabled={m.refresh.isPending} onClick={() => m.refresh.mutate(c.id)}><RefreshCw /></Button>
                      <Button size="icon-sm" variant="ghost" aria-label="연결 해제" onClick={() => confirm(`'${c.name}' 연결을 해제할까요?`) && m.remove.mutate(c.id)}><Trash2 /></Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 외부 일정 상세 (읽기 전용) ─────────────

export function ExternalEventDialog({ event, onClose }: { event: DisplayEvent | null; onClose: () => void }) {
  return (
    <Dialog open={!!event} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        {event && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <span className="size-3 shrink-0 rounded-full" style={{ background: event.external?.color }} aria-hidden />
                {event.title}
              </DialogTitle>
              <DialogDescription>{rangeLabel(event)}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-sm">
              {event.location && <p className="flex items-center gap-1.5"><MapPin className="size-4 text-muted-foreground" />{event.location}</p>}
              {event.description && <p className="whitespace-pre-wrap text-muted-foreground">{event.description}</p>}
              <p className="text-xs text-muted-foreground">&lsquo;{event.external?.name}&rsquo;에서 가져온 일정입니다 · 나에게만 보이며, 수정은 구글 캘린더에서 하세요.</p>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
