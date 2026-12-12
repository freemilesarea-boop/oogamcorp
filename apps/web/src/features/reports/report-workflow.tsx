'use client';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Cog, ListPlus, MessageSquare, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiGet, type Paginated } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime, timeAgo } from '@/lib/utils';
import {
  STATUSES, STATUS_LABELS, STATUS_VARIANT, useAddReportNote, useCreateTaskFromReport, useReportAssignees, useReportNotes, useUpdateReport,
  type ReportDetail, type ReportNote, type ReportStatus,
} from './api';

export function StatusBadge({ status }: { status: ReportStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABELS[status]}</Badge>;
}

/** 상세 패널의 처리 영역: 상태·담당자 (reports.manage), 업무로 만들기 */
export function ReportControls({ report }: { report: ReportDetail }) {
  const can = useCan();
  const manage = can('reports.manage');
  const update = useUpdateReport(report.id);
  const assignees = useReportAssignees(manage);
  const [taskOpen, setTaskOpen] = useState(false);

  const change = (body: { status?: ReportStatus; assigneeId?: string | null }, msg: string) =>
    update.mutate(body, { onSuccess: () => toast.success(msg), onError: (e) => toast.error((e as Error).message) });

  return (
    <div className="grid gap-2 rounded-md bg-muted/40 p-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
      {manage ? (
        <>
          <div className="grid gap-1">
            <Label htmlFor="report-status">처리 상태</Label>
            <NativeSelect
              id="report-status"
              value={report.status}
              disabled={update.isPending}
              onChange={(e) => change({ status: e.target.value as ReportStatus }, `상태를 '${STATUS_LABELS[e.target.value as ReportStatus]}'(으)로 바꿨습니다.`)}
              className="sm:w-32"
            >
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
            </NativeSelect>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="report-assignee">담당자</Label>
            <NativeSelect
              id="report-assignee"
              value={report.assigneeId ?? ''}
              disabled={update.isPending}
              onChange={(e) => change({ assigneeId: e.target.value || null }, e.target.value ? '담당자를 지정했습니다.' : '담당자를 해제했습니다.')}
            >
              <option value="">미배정</option>
              {/* 목록에 아직 없더라도 현재 담당자는 보이게 */}
              {report.assignee && !(assignees.data ?? []).some((u) => u.id === report.assignee?.id) && (
                <option value={report.assignee.id}>{report.assignee.name}</option>
              )}
              {(assignees.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </NativeSelect>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-2">
          <span className="text-muted-foreground">처리 상태</span>
          <StatusBadge status={report.status} />
          <span className="ml-2 text-muted-foreground">담당자</span>
          <span>{report.assignee?.name ?? '미배정'}</span>
        </div>
      )}
      {can('tasks.write') && (
        <Button variant="outline" size="sm" onClick={() => setTaskOpen(true)}><ListPlus />업무로 만들기</Button>
      )}
      {report.resolvedAt && <p className="text-xs text-muted-foreground sm:col-span-3">해결 {formatDateTime(report.resolvedAt)}</p>}
      {taskOpen && <CreateTaskDialog report={report} open={taskOpen} onOpenChange={setTaskOpen} />}
    </div>
  );
}

const NOTE_ICON = { NOTE: MessageSquare, STATUS: Cog, ASSIGN: UserRound, TASK: ClipboardList } as const;

/** 메모·처리 기록 타임라인 + 메모 남기기 */
export function ReportNotes({ id }: { id: string }) {
  const notes = useReportNotes(id);
  const add = useAddReportNote(id);
  const [body, setBody] = useState('');

  const submit = () => {
    const text = body.trim();
    if (!text) return;
    add.mutate(text, {
      onSuccess: () => { setBody(''); toast.success('메모를 남겼습니다.'); },
      onError: (e) => toast.error((e as Error).message),
    });
  };

  return (
    <section aria-label="메모와 처리 기록" className="flex flex-col gap-3 border-t border-border pt-3">
      <h3 className="text-sm font-semibold">메모·처리 기록</h3>
      {notes.isLoading ? (
        <p className="text-xs text-muted-foreground">불러오는 중…</p>
      ) : !notes.data?.length ? (
        <p className="text-xs text-muted-foreground">아직 기록이 없습니다.</p>
      ) : (
        <ol className="flex flex-col gap-2" aria-label="기록 목록">
          {notes.data.map((n) => <NoteItem key={n.id} note={n} />)}
        </ol>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`note-${id}`} className="sr-only">메모</Label>
        <Textarea
          id={`note-${id}`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={5000}
          rows={3}
          placeholder="확인한 내용이나 조치 사항을 남기세요."
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}
        />
        <div className="flex justify-end">
          <Button size="sm" onClick={submit} disabled={!body.trim() || add.isPending}>메모 남기기</Button>
        </div>
      </div>
    </section>
  );
}

function NoteItem({ note }: { note: ReportNote }) {
  const Icon = NOTE_ICON[note.kind];
  const system = note.kind !== 'NOTE';
  const who = note.author?.name ?? (note.authorId ? '알 수 없음' : '자동');
  return (
    <li className="flex gap-2 text-sm">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-card" aria-hidden>
        <Icon className="size-3.5 text-muted-foreground" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{who}</span>
          <time dateTime={note.createdAt} title={formatDateTime(note.createdAt)}>{timeAgo(note.createdAt)}</time>
        </div>
        {note.kind === 'TASK' && note.meta?.link ? (
          <Link href={note.meta.link} className="text-sm text-accent underline-offset-2 hover:underline">{note.body}</Link>
        ) : (
          <p className={system ? 'text-muted-foreground' : 'whitespace-pre-wrap break-words'}>{note.body}</p>
        )}
      </div>
    </li>
  );
}

function CreateTaskDialog({ report, open, onOpenChange }: { report: ReportDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateTaskFromReport(report.id);
  const [title, setTitle] = useState(`[${report.source}] ${report.title}`.slice(0, 300));
  const [projectId, setProjectId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const projects = useQuery({
    queryKey: ['projects', 'mine-options'],
    queryFn: () => apiGet<Paginated<{ id: string; key: string; name: string }>>('/projects', { mine: 'true', pageSize: 100 }),
    enabled: open,
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    create.mutate(
      { title: title.trim() || undefined, projectId: projectId || undefined, dueDate: dueDate || undefined, assigneeIds: assigneeIds.length ? assigneeIds : undefined },
      {
        onSuccess: (r) => {
          toast.success('업무로 등록했습니다.', { action: { label: '열기', onClick: () => { window.location.href = r.task.link; } } });
          onOpenChange(false);
        },
        onError: (err) => toast.error((err as Error).message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>업무로 만들기</DialogTitle>
            <DialogDescription>리포트 제목·링크·본문을 업무 설명에 담아 등록합니다.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="task-title">업무 제목</Label>
            <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="task-project">프로젝트</Label>
            <NativeSelect id="task-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">프로젝트 없음 (개인 업무)</option>
              {(projects.data?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.key ? `${p.key} · ` : ''}{p.name}</option>)}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="task-due">마감일</Label>
            <Input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label>담당자</Label>
            <UserPicker value={assigneeIds} onChange={setAssigneeIds} placeholder="업무 담당자 선택" />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" disabled={create.isPending || !title.trim()}>등록</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
