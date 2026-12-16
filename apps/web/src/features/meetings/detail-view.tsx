'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowLeft, ArrowUp, ExternalLink, FileText, Globe, ImagePlus, Link2, ListChecks, Lock, MapPin, Paperclip, Plus, Save, Send, Trash2, Users, X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Avatar, Checkbox } from '@/components/ui/misc';
import { uploadDirect } from '@/features/docs/media/upload-client';
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from '@/lib/api';
import { useDirectory } from '@/lib/directory';
import { cn, formatDateTime } from '@/lib/utils';
import { MeetingStatusBadge } from './list-view';
import { fromKstInput, meetingWhen, toKstInput } from './time';
import { TASK_STATUS_LABELS, VISIBILITY_LABELS, type ActionItem, type MeetingDetail, type MeetingVisibility } from './types';

interface ItemDraft {
  key: string;
  id?: string;
  text: string;
  assigneeId: string;
  dueDate: string;
  done: boolean;
  task: ActionItem['task'];
}

interface Draft {
  title: string;
  start: string;
  end: string;
  location: string;
  visibility: MeetingVisibility;
  attendeeIds: string[];
  externalAttendees: string;
  agenda: string;
  notes: string;
  decisions: string;
  links: { label: string; url: string }[];
  items: ItemDraft[];
}

let seq = 0;
const toDraft = (d: MeetingDetail): Draft => ({
  title: d.title,
  start: toKstInput(d.meetingAt),
  end: d.endAt ? toKstInput(d.endAt).slice(11) : '',
  location: d.location ?? '',
  visibility: d.visibility,
  attendeeIds: d.attendees.map((a) => a.id),
  externalAttendees: d.externalAttendees,
  agenda: d.agenda,
  notes: d.notes,
  decisions: d.decisions,
  links: d.links.map((l) => ({ ...l })),
  items: d.actionItems.map((i) => ({ key: i.id, id: i.id, text: i.text, assigneeId: i.assignee?.id ?? '', dueDate: i.dueDate ?? '', done: i.done, task: i.task })),
});

/** 저장 본문 + 입력 오류 */
export function meetingPayload(d: Draft, baseUpdatedAt: string): { payload?: object; error?: string } {
  if (!d.title.trim()) return { error: '회의 제목을 입력하세요.' };
  const meetingAt = fromKstInput(d.start);
  if (!meetingAt) return { error: '회의 일시를 입력하세요.' };
  let endAt: string | null = null;
  if (d.end) {
    endAt = fromKstInput(`${d.start.slice(0, 10)}T${d.end}`);
    if (!endAt) return { error: '종료 시각을 확인하세요.' };
    if (endAt < meetingAt) return { error: '종료 시각이 시작보다 빠릅니다.' };
  }
  const items = d.items.filter((i) => i.text.trim() || i.id);
  for (const [n, i] of items.entries()) if (!i.text.trim()) return { error: `${n + 1}번째 할 일 내용을 입력하세요.` };
  const links = d.links.filter((l) => l.url.trim() || l.label.trim());
  for (const l of links) if (!/^https?:\/\/\S+$/i.test(l.url.trim())) return { error: `링크 주소는 https:// 로 시작해야 합니다: ${l.label || l.url || '(빈 주소)'}` };
  return {
    payload: {
      baseUpdatedAt,
      title: d.title.trim(),
      meetingAt,
      endAt,
      location: d.location.trim() || null,
      visibility: d.visibility,
      attendeeIds: d.attendeeIds,
      externalAttendees: d.externalAttendees,
      agenda: d.agenda,
      notes: d.notes,
      decisions: d.decisions,
      links: links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })),
      actionItems: items.map((i) => ({
        ...(i.id ? { id: i.id } : {}),
        text: i.text.trim(),
        assigneeId: i.assigneeId || null,
        dueDate: i.dueDate || null,
        done: i.done,
      })),
    },
  };
}

export function MeetingDetailView({ id }: { id: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const key = ['meetings', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<MeetingDetail>(`/meeting-notes/${id}`) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (q.data && (!draft || !dirty)) setDraft(toDraft(q.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const applied = (d: MeetingDetail) => {
    qc.setQueryData(key, d);
    qc.invalidateQueries({ queryKey: ['meetings', 'list'] });
    setDirty(false);
    setDraft(toDraft(d));
  };

  /** 저장 (바뀐 게 없으면 건너뜀) */
  const saveNow = async (): Promise<MeetingDetail> => {
    if (!dirty && q.data) return q.data;
    if (!draft || !q.data) throw new Error('불러오는 중입니다.');
    const { payload, error } = meetingPayload(draft, q.data.updatedAt);
    if (error) throw new Error(error);
    const d = await apiPut<MeetingDetail>(`/meeting-notes/${id}`, payload);
    applied(d);
    return d;
  };
  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 409) {
      toast.error('다른 참석자가 먼저 고쳤습니다. 내 변경을 복사해 두고 새로고침하세요.', { duration: 8000 });
      return;
    }
    toast.error(e instanceof Error ? e.message : '처리하지 못했습니다.');
  };

  const save = useMutation({ mutationFn: saveNow, onSuccess: () => toast.success('저장했습니다.'), onError });
  const share = useMutation({
    mutationFn: async () => { await saveNow(); return apiPost<MeetingDetail>(`/meeting-notes/${id}/share`); },
    onSuccess: (d) => { applied(d); toast.success('참석자에게 회의록을 공유했습니다.'); },
    onError,
  });
  const makeTasks = useMutation({
    mutationFn: async (index?: number) => {
      const saved = await saveNow();
      // 저장한 뒤 같은 순서의 할 일을 등록 (새 할 일은 저장해야 id 가 생긴다)
      if (index === undefined) return apiPost<{ created: number; note: MeetingDetail }>(`/meeting-notes/${id}/tasks`);
      const item = saved.actionItems[index];
      if (!item) throw new Error('할 일을 찾을 수 없습니다.');
      return apiPost<{ created: number; note: MeetingDetail }>(`/meeting-notes/${id}/action-items/${item.id}/task`);
    },
    onSuccess: (r) => {
      applied(r.note);
      toast.success(r.created ? `업무 ${r.created}건을 등록했습니다. 담당자의 '내 업무'에 들어갔습니다.` : '새로 등록할 할 일이 없습니다.');
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/meeting-notes/${id}`),
    onSuccess: () => { setDirty(false); qc.invalidateQueries({ queryKey: ['meetings', 'list'] }); router.push('/admin/meetings'); },
    onError,
  });

  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data || !draft) return <LoadingRows />;
  const m = q.data;
  const edit = m.canEdit;
  const busy = save.isPending || share.isPending || makeTasks.isPending || remove.isPending;
  const patch = (p: Partial<Draft>) => { setDraft({ ...draft, ...p }); setDirty(true); };
  const patchItem = (k: string, p: Partial<ItemDraft>) => patch({ items: draft.items.map((i) => (i.key === k ? { ...i, ...p } : i)) });
  const addItem = () => patch({ items: [...draft.items, { key: `n${++seq}`, text: '', assigneeId: '', dueDate: '', done: false, task: null }] });
  const move = (idx: number, dir: -1 | 1) => {
    const items = [...draft.items];
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    [items[idx], items[j]] = [items[j], items[idx]];
    patch({ items });
  };
  const pendingTasks = draft.items.filter((i) => i.text.trim() && !i.task && !i.done).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          {edit ? (
            <Input
              aria-label="회의 제목"
              className="h-11 text-lg font-semibold"
              value={draft.title}
              maxLength={200}
              onChange={(e) => patch({ title: e.target.value })}
            />
          ) : (
            <h1 className="text-2xl font-semibold">{m.title}</h1>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <MeetingStatusBadge status={m.status} />
            {m.visibility === 'COMPANY' ? <span className="inline-flex items-center gap-1"><Globe className="size-3.5" />전체 공개</span> : <span className="inline-flex items-center gap-1"><Lock className="size-3.5" />참석자만</span>}
            {m.createdBy ? <span>작성 {m.createdBy.name}</span> : null}
            <span>최근 수정 {formatDateTime(m.updatedAt)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" asChild><Link href="/admin/meetings"><ArrowLeft />목록</Link></Button>
          {edit ? (
            <>
              <Button variant="outline" disabled={busy || !dirty} onClick={() => save.mutate()}><Save />저장</Button>
              <Button disabled={busy} onClick={() => share.mutate()}>
                <Send />{m.status === 'SHARED' ? '다시 알리기' : '참석자에게 공유'}
              </Button>
            </>
          ) : null}
          {m.canDelete ? (
            <Button variant="ghost" aria-label="회의록 삭제" disabled={busy} onClick={() => { if (window.confirm('이 회의록을 삭제할까요? 사진·첨부도 함께 사라집니다. (이미 등록한 업무는 남습니다)')) remove.mutate(); }}>
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-5 sm:grid-cols-2 lg:grid-cols-4">
          {edit ? (
            <>
              <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">회의 일시</span>
                <Input aria-label="회의 일시" type="datetime-local" value={draft.start} onChange={(e) => patch({ start: e.target.value })} /></label>
              <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">종료 시각</span>
                <Input aria-label="종료 시각" type="time" value={draft.end} onChange={(e) => patch({ end: e.target.value })} /></label>
              <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">장소</span>
                <Input aria-label="장소" placeholder="회의실·온라인 링크" value={draft.location} maxLength={200} onChange={(e) => patch({ location: e.target.value })} /></label>
              <label className="space-y-1 text-sm"><span className="text-xs text-muted-foreground">공개 범위</span>
                <NativeSelect aria-label="공개 범위" value={draft.visibility} onChange={(e) => patch({ visibility: e.target.value as MeetingVisibility })}>
                  <option value="ATTENDEES">{VISIBILITY_LABELS.ATTENDEES} — 작성자·참석자만 봄</option>
                  <option value="COMPANY">{VISIBILITY_LABELS.COMPANY} — 공유 후 모두가 봄</option>
                </NativeSelect></label>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:col-span-2 lg:col-span-4">
              <span>{meetingWhen(m.meetingAt, m.endAt)}</span>
              {m.location ? <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{m.location}</span> : null}
            </div>
          )}
          <div className="space-y-1 sm:col-span-2 lg:col-span-4">
            <span className="flex items-center gap-1 text-xs text-muted-foreground"><Users className="size-3.5" />참석자</span>
            {edit ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <UserPicker value={draft.attendeeIds} onChange={(ids) => patch({ attendeeIds: ids })} placeholder="참석자 선택" />
                <Input aria-label="외부 참석자" placeholder="외부 참석자 (예: 대행사 김OO, 고객사 박OO)" value={draft.externalAttendees} maxLength={1000} onChange={(e) => patch({ externalAttendees: e.target.value })} />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {m.attendees.map((a) => <span key={a.id} className="inline-flex items-center gap-1"><Avatar name={a.name} src={a.avatarUrl} className="size-5" />{a.name}</span>)}
                {m.externalAttendees ? <span className="text-muted-foreground">외부: {m.externalAttendees}</span> : null}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <TextCard label="안건" value={draft.agenda} edit={edit} rows={3} placeholder={'1. \n2. '} onChange={(v) => patch({ agenda: v })} />
      <TextCard label="회의 내용" value={draft.notes} edit={edit} rows={10} placeholder="논의한 내용을 적어 주세요." onChange={(v) => patch({ notes: v })} />
      <TextCard label="결정 사항" value={draft.decisions} edit={edit} rows={4} placeholder="정해진 것" highlight onChange={(v) => patch({ decisions: v })} />

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="flex items-center gap-1.5 text-base"><ListChecks className="size-4" />할 일</CardTitle>
          {edit ? (
            <div className="flex flex-wrap gap-2">
              {m.canCreateTasks && pendingTasks > 0 ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => makeTasks.mutate(undefined)}>할 일 {pendingTasks}건 모두 업무로 등록</Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={addItem}><Plus />할 일 추가</Button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-2">
          {draft.items.length === 0 ? <p className="py-2 text-sm text-muted-foreground">회의에서 정한 할 일과 담당자·마감일을 적으면 업무로 바로 등록할 수 있습니다.</p> : null}
          {draft.items.map((i, idx) =>
            edit ? (
              <ItemRow
                key={i.key}
                item={i}
                n={idx + 1}
                last={idx === draft.items.length - 1}
                canTask={m.canCreateTasks}
                busy={busy}
                onChange={(p) => patchItem(i.key, p)}
                onMove={(d) => move(idx, d)}
                onRemove={() => patch({ items: draft.items.filter((x) => x.key !== i.key) })}
                onTask={() => makeTasks.mutate(draft.items.filter((x) => x.text.trim() || x.id).indexOf(i))}
              />
            ) : (
              <div key={i.key} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm" data-testid="action-item">
                <span className={cn('flex-1', i.done && 'text-muted-foreground line-through')}>{i.text}</span>
                {m.actionItems.find((x) => x.id === i.id)?.assignee?.name ? <span className="text-xs">{m.actionItems.find((x) => x.id === i.id)?.assignee?.name}</span> : null}
                {i.dueDate ? <span className="text-xs text-muted-foreground">~{i.dueDate}</span> : null}
                <TaskBadge task={i.task} />
              </div>
            ),
          )}
        </CardContent>
      </Card>

      <LinksCard links={draft.links} edit={edit} onChange={(links) => patch({ links })} />
      <AttachmentsCard note={m} queryKey={key} />

      {edit && dirty ? (
        <div className="sticky bottom-0 z-30 -mx-1 flex items-center justify-end gap-2 rounded-t-lg border border-border bg-background/95 p-3 shadow-sm backdrop-blur">
          <span className="mr-auto text-sm text-muted-foreground">저장하지 않은 변경이 있습니다.</span>
          <Button variant="outline" disabled={busy} onClick={() => save.mutate()}><Save />저장</Button>
          {m.status === 'DRAFT' ? <Button disabled={busy} onClick={() => share.mutate()}><Send />저장하고 공유</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

function TaskBadge({ task }: { task: ActionItem['task'] }) {
  if (!task) return null;
  return (
    <Link href={`/admin/my-tasks?task=${task.id}`} className="shrink-0">
      <Badge variant={task.status === 'DONE' ? 'success' : 'info'}>업무 · {TASK_STATUS_LABELS[task.status]}</Badge>
    </Link>
  );
}

function ItemRow({ item, n, last, canTask, busy, onChange, onMove, onRemove, onTask }: {
  item: ItemDraft;
  n: number;
  last: boolean;
  canTask: boolean;
  busy: boolean;
  onChange: (p: Partial<ItemDraft>) => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
  onTask: () => void;
}) {
  const { data: users = [] } = useDirectory();
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2 sm:flex-row sm:items-center" data-testid="action-item-editor">
      <div className="flex flex-1 items-center gap-2">
        <Checkbox aria-label={`${n}번 할 일 완료`} checked={item.done} disabled={item.task?.status === 'DONE'} onCheckedChange={(v) => onChange({ done: v === true })} />
        <Input aria-label={`${n}번 할 일`} placeholder="할 일 (예: 1월 광고안 작성)" className={cn(item.done && 'line-through')} value={item.text} maxLength={500} onChange={(e) => onChange({ text: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label={`${n}번 담당자`} className="w-36" value={item.assigneeId} onChange={(e) => onChange({ assigneeId: e.target.value })}>
          <option value="">담당자 없음</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </NativeSelect>
        <Input aria-label={`${n}번 마감일`} type="date" className="w-40" value={item.dueDate} onChange={(e) => onChange({ dueDate: e.target.value })} />
        {item.task ? <TaskBadge task={item.task} /> : canTask && !item.done ? (
          <Button size="sm" variant="ghost" disabled={busy || !item.text.trim()} onClick={onTask}>업무로 등록</Button>
        ) : null}
        <Button size="icon" variant="ghost" aria-label={`${n}번 위로`} disabled={n === 1} onClick={() => onMove(-1)}><ArrowUp /></Button>
        <Button size="icon" variant="ghost" aria-label={`${n}번 아래로`} disabled={last} onClick={() => onMove(1)}><ArrowDown /></Button>
        <Button size="icon" variant="ghost" aria-label={`${n}번 할 일 삭제`} onClick={onRemove}><X /></Button>
      </div>
    </div>
  );
}

function TextCard({ label, value, edit, rows, placeholder, highlight, onChange }: {
  label: string; value: string; edit: boolean; rows: number; placeholder: string; highlight?: boolean; onChange: (v: string) => void;
}) {
  if (!edit && !value.trim()) return null;
  const id = `mt-${label}`;
  return (
    <Card className={cn(highlight && 'border-primary/40')}>
      <CardHeader className="pb-2"><CardTitle className="text-base"><label htmlFor={id}>{label}</label></CardTitle></CardHeader>
      <CardContent>
        {edit ? (
          <Textarea id={id} rows={rows} placeholder={placeholder} value={value} maxLength={label === '회의 내용' ? 50_000 : 20_000} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <p id={id} className="whitespace-pre-wrap text-sm leading-relaxed">{value}</p>
        )}
      </CardContent>
    </Card>
  );
}

function LinksCard({ links, edit, onChange }: { links: { label: string; url: string }[]; edit: boolean; onChange: (l: { label: string; url: string }[]) => void }) {
  if (!edit && links.length === 0) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="flex items-center gap-1.5 text-base"><Link2 className="size-4" />링크</CardTitle>
        {edit ? <Button size="sm" variant="outline" onClick={() => onChange([...links, { label: '', url: '' }])}><Plus />링크 추가</Button> : null}
      </CardHeader>
      <CardContent className="space-y-2">
        {links.length === 0 ? <p className="text-sm text-muted-foreground">회의 자료·녹화·참고 문서 주소를 붙여 넣으세요.</p> : null}
        {links.map((l, i) =>
          edit ? (
            <div key={i} className="flex flex-col gap-2 sm:flex-row">
              <Input aria-label={`링크 ${i + 1} 이름`} className="sm:w-56" placeholder="이름 (예: 발표 자료)" value={l.label} maxLength={200} onChange={(e) => onChange(links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Input aria-label={`링크 ${i + 1} 주소`} placeholder="https://" value={l.url} maxLength={2000} onChange={(e) => onChange(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
              <Button size="icon" variant="ghost" aria-label={`링크 ${i + 1} 삭제`} onClick={() => onChange(links.filter((_, j) => j !== i))}><X /></Button>
            </div>
          ) : (
            <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-sm text-primary hover:underline">
              <ExternalLink className="size-3.5" />{l.label || l.url}
            </a>
          ),
        )}
      </CardContent>
    </Card>
  );
}

function AttachmentsCard({ note, queryKey }: { note: MeetingDetail; queryKey: unknown[] }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const edit = note.canEdit;
  const refresh = async () => {
    const fresh = await apiGet<MeetingDetail>(`/meeting-notes/${note.id}`);
    qc.setQueryData<MeetingDetail>(queryKey, (old) => (old ? { ...old, attachments: fresh.attachments, updatedAt: fresh.updatedAt } : fresh));
  };
  const upload = async (files: File[]) => {
    for (const f of files) {
      setUploading(f.name);
      try {
        await uploadDirect(f, { target: { targetType: 'MEETING_NOTE', targetId: note.id } });
      } catch (e) {
        toast.error(`${f.name}: ${e instanceof Error ? e.message : '업로드 실패'}`);
      }
    }
    setUploading(null);
    await refresh();
  };
  const del = useMutation({
    mutationFn: (fileId: string) => apiDelete(`/files/${fileId}`),
    onSuccess: (_r, fileId) => qc.setQueryData<MeetingDetail>(queryKey, (old) => (old ? { ...old, attachments: old.attachments.filter((a) => a.id !== fileId) } : old)),
    onError: (e) => toast.error(e instanceof Error ? e.message : '삭제하지 못했습니다.'),
  });
  if (!edit && note.attachments.length === 0) return null;
  const images = note.attachments.filter((a) => a.isImage);
  const others = note.attachments.filter((a) => !a.isImage);
  return (
    <Card
      onDragOver={edit ? (e) => { e.preventDefault(); setDrag(true); } : undefined}
      onDragLeave={edit ? () => setDrag(false) : undefined}
      onDrop={edit ? (e) => { e.preventDefault(); setDrag(false); void upload([...e.dataTransfer.files]); } : undefined}
      className={cn(drag && 'ring-2 ring-primary')}
    >
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="flex items-center gap-1.5 text-base"><Paperclip className="size-4" />사진·첨부 파일</CardTitle>
        {edit ? (
          <>
            <input ref={input} type="file" multiple className="hidden" aria-label="사진·파일 선택" onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void upload(fs); }} />
            <Button size="sm" variant="outline" disabled={!!uploading} onClick={() => input.current?.click()}>
              <ImagePlus />{uploading ? `올리는 중… ${uploading}` : '사진·파일 올리기'}
            </Button>
          </>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {note.attachments.length === 0 ? <p className="text-sm text-muted-foreground">화이트보드 사진, 발표 자료를 끌어 놓거나 &lsquo;사진·파일 올리기&rsquo;를 누르세요.</p> : null}
        {images.length ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {images.map((a) => (
              <figure key={a.id} className="relative overflow-hidden rounded-md border border-border bg-muted/30">
                <a href={a.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url} alt={a.originalName} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                </a>
                <figcaption className="truncate px-2 py-1 text-xs text-muted-foreground">{a.originalName}</figcaption>
                {edit ? <Button size="icon" variant="secondary" className="absolute right-1 top-1 size-7" aria-label={`${a.originalName} 삭제`} onClick={() => del.mutate(a.id)}><X /></Button> : null}
              </figure>
            ))}
          </div>
        ) : null}
        {others.map((a) => (
          <div key={a.id} className="flex items-center gap-2 text-sm">
            <FileText className="size-4 text-muted-foreground" />
            <a href={a.url} className="truncate text-primary hover:underline">{a.originalName}</a>
            {edit ? <Button size="icon" variant="ghost" className="size-7" aria-label={`${a.originalName} 삭제`} onClick={() => del.mutate(a.id)}><X /></Button> : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
