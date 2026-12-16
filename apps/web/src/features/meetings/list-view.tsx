'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarPlus, CheckSquare, Globe, Lock, MapPin, Plus, ScrollText, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { AvatarStack } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, apiPost, type Paginated } from '@/lib/api';
import { meetingWhen } from './time';
import type { EventCandidate, MeetingListItem } from './types';

export function MeetingStatusBadge({ status }: { status: MeetingListItem['status'] }) {
  return status === 'SHARED' ? <Badge variant="info">공유됨</Badge> : <Badge variant="muted">작성 중</Badge>;
}

export function MeetingsView() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const scope = sp.get('scope') === 'all' ? 'all' : 'mine';
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [term, setTerm] = useState(q);
  const [pickOpen, setPickOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => { setTerm(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const list = useQuery({
    queryKey: ['meetings', 'list', { scope, term, page }],
    queryFn: () => apiGet<Paginated<MeetingListItem>>('/meeting-notes', { scope, page, pageSize: 20, ...(term ? { q: term } : {}) }),
  });

  const create = useMutation({
    mutationFn: (body: { eventId?: string }) => apiPost<{ id: string; created: boolean }>('/meeting-notes', body),
    onSuccess: (r) => router.push(`/admin/meetings/${r.id}`),
    onError: (e) => toast.error(e instanceof Error ? e.message : '회의록을 만들지 못했습니다.'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={scope} onValueChange={(v) => { setPage(1); router.replace(`${pathname}${v === 'all' ? '?scope=all' : ''}`); }}>
            <TabsList aria-label="보기 범위">
              <TabsTrigger value="mine" noPanel>내 회의</TabsTrigger>
              <TabsTrigger value="all" noPanel>전체</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="회의록 검색" className="w-64 pl-8" placeholder="제목·내용·결정 사항 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setPickOpen(true)}><CalendarPlus />일정에서 불러오기</Button>
          <Button disabled={create.isPending} onClick={() => create.mutate({})}><Plus />새 회의록</Button>
        </div>
      </div>

      {list.error ? <ErrorState error={list.error} /> : !list.data ? <LoadingRows /> : list.data.items.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title={term ? '검색 결과가 없습니다' : scope === 'all' ? '볼 수 있는 회의록이 없습니다' : '아직 회의록이 없습니다'}
          description="'일정에서 불러오기'를 누르면 캘린더 회의의 제목·시간·장소·참석자가 자동으로 채워집니다."
        />
      ) : (
        <>
          <ul className="space-y-2" aria-label="회의록 목록">
            {list.data.items.map((m) => (
              <li key={m.id}>
                <Link href={`/admin/meetings/${m.id}`} className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Card className="p-4 transition-colors hover:bg-muted/40">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{m.title}</span>
                      <MeetingStatusBadge status={m.status} />
                      {m.visibility === 'COMPANY' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Globe className="size-3" />전체 공개</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" />참석자만</span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{meetingWhen(m.meetingAt, m.endAt)}</span>
                      {m.location ? <span className="inline-flex items-center gap-1"><MapPin className="size-3" />{m.location}</span> : null}
                      {m.attendees.length ? <span className="inline-flex items-center gap-1.5"><AvatarStack users={m.attendees} />{m.attendees.length}명</span> : null}
                      {m.actionCount ? (
                        <span className="inline-flex items-center gap-1"><CheckSquare className="size-3" />할 일 {m.actionDone}/{m.actionCount} 완료</span>
                      ) : null}
                    </div>
                    {m.decisionsPreview ? <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">결정: {m.decisionsPreview}</p> : null}
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={list.data.page} totalPages={list.data.totalPages} onChange={setPage} />
        </>
      )}

      <EventPicker open={pickOpen} onOpenChange={setPickOpen} onPick={(eventId) => create.mutate({ eventId })} busy={create.isPending} />
    </div>
  );
}

function EventPicker({ open, onOpenChange, onPick, busy }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (id: string) => void; busy: boolean }) {
  const q = useQuery({
    queryKey: ['meetings', 'event-candidates'],
    queryFn: () => apiGet<EventCandidate[]>('/meeting-notes/event-candidates'),
    enabled: open,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>일정에서 회의록 만들기</DialogTitle>
          <DialogDescription>최근 2주 ~ 내일 사이 내가 만들었거나 초대된 회의입니다. 이미 회의록이 있으면 그 회의록을 엽니다.</DialogDescription>
        </DialogHeader>
        {q.error ? <ErrorState error={q.error} /> : !q.data ? <LoadingRows rows={3} /> : q.data.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">불러올 회의 일정이 없습니다.</p>
        ) : (
          <ul className="max-h-96 space-y-1 overflow-y-auto" aria-label="회의 일정">
            {q.data.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onPick(e.id)}
                  className="flex w-full items-start justify-between gap-3 rounded-md border border-border p-3 text-left hover:bg-muted/50 disabled:opacity-60"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{e.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {meetingWhen(e.startAt, e.endAt)}{e.location ? ` · ${e.location}` : ''} · 참석 {e.attendeeCount + 1}명
                    </span>
                  </span>
                  {e.noteId ? <Badge variant="success">회의록 있음</Badge> : <Badge variant="outline">새로 쓰기</Badge>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
