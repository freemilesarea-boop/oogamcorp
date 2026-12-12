'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Bell, CheckCheck, CheckSquare, Clock, Inbox, Megaphone, MessageSquare, Settings2, Stamp, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { CATEGORY_LABELS, categoryQuery, groupByDate, type NotificationCategory } from '@/features/notifications/categories';
import { NotificationPreferencesCard } from '@/features/notifications/preferences-card';
import { PushSettingsCard } from '@/features/push/push';
import { apiDelete, apiGet, apiPost, type Paginated } from '@/lib/api';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

/** 종류별 이름·아이콘 (모르는 새 종류는 시스템 아이콘으로 표시) */
const TYPES: Record<string, { label: string; icon: typeof Bell }> = {
  MENTION: { label: '멘션', icon: AtSign },
  TASK_ASSIGNED: { label: '업무 배정', icon: CheckSquare },
  TASK_DUE: { label: '마감 임박', icon: Clock },
  APPROVAL_REQUESTED: { label: '결재 요청', icon: Stamp },
  APPROVAL_COMPLETED: { label: '결재 완료', icon: Stamp },
  APPROVAL_CHANGES_REQUESTED: { label: '보완 요청', icon: Stamp },
  ANNOUNCEMENT: { label: '공지', icon: Megaphone },
  COMMENT: { label: '댓글', icon: MessageSquare },
  REPORT: { label: '받은 리포트', icon: Bell },
  SYSTEM: { label: '시스템', icon: Bell },
  REPORT: { label: '리포트', icon: Inbox },
};

const CATEGORIES: NotificationCategory[] = ['all', 'work', 'approval', 'announcement', 'system'];

interface PushStatus { enabled: boolean }

export default function NotificationsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [category, setCategory] = useState<NotificationCategory>('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showSettings, setShowSettings] = useState(false);
  const [confirm, setConfirm] = useState<null | 'selected' | 'read'>(null);
  const pushStatus = useQuery({ queryKey: ['push-status'], queryFn: () => apiGet<PushStatus>('/notifications/push/status') });

  const list = useQuery({
    queryKey: ['notifications', 'page', tab, category, page],
    queryFn: () => apiGet<Paginated<Notification>>('/notifications', { page, pageSize: 25, unread: tab === 'unread' ? 'true' : undefined, ...categoryQuery(category) }),
  });
  const items = useMemo(() => list.data?.items ?? [], [list.data]);
  const groups = useMemo(() => groupByDate(items), [items]);

  // 화면에 없는 항목은 선택에서 뺀다 (페이지·탭 이동, 삭제 후)
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(items.map((n) => n.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  const refresh = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
  const onError = (e: unknown) => toast.error((e as Error).message);
  const read = useMutation({ mutationFn: (id: string) => apiPost(`/notifications/${id}/read`), onSuccess: refresh, onError });
  const readAll = useMutation({
    mutationFn: () => apiPost<{ updated: number }>('/notifications/read-all'),
    onSuccess: (r) => { toast.success(`${r.updated}개 알림을 읽음 처리했습니다.`); refresh(); },
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => apiDelete(`/notifications/${id}`), onSuccess: refresh, onError });
  const bulkRead = useMutation({
    mutationFn: (ids: string[]) => apiPost<{ updated: number }>('/notifications/bulk-read', { ids }),
    onSuccess: (r) => { toast.success(`${r.updated}개 알림을 읽음 처리했습니다.`); setSelected(new Set()); refresh(); },
    onError,
  });
  const bulkDelete = useMutation({
    mutationFn: (ids: string[]) => apiPost<{ deleted: number }>('/notifications/bulk-delete', { ids }),
    onSuccess: (r) => { toast.success(`${r.deleted}개 알림을 삭제했습니다.`); setSelected(new Set()); refresh(); },
    onError,
  });
  const deleteRead = useMutation({
    mutationFn: () => apiDelete<{ deleted: number }>('/notifications/read'),
    onSuccess: (r) => { toast.success(r.deleted ? `읽은 알림 ${r.deleted}개를 삭제했습니다.` : '삭제할 읽은 알림이 없습니다.'); refresh(); },
    onError,
  });

  const toggle = (id: string, on: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const allSelected = items.length > 0 && items.every((n) => selected.has(n.id));
  const someSelected = selected.size > 0;
  const selectedIds = [...selected];
  const selectedUnread = items.filter((n) => selected.has(n.id) && !n.readAt).length;

  return (
    <>
      <PageHeader
        title="알림"
        description="업무 배정, 결재, 멘션, 공지 알림을 한 곳에서 확인합니다."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => readAll.mutate()} loading={readAll.isPending}><CheckCheck />모두 읽음</Button>
            <Button variant="outline" size="sm" onClick={() => setConfirm('read')} disabled={deleteRead.isPending}><Trash2 />읽은 알림 삭제</Button>
            <Button variant={showSettings ? 'secondary' : 'outline'} size="sm" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings}><Settings2 />알림 설정</Button>
          </div>
        }
      />
      <PushSettingsCard />
      {showSettings && <NotificationPreferencesCard pushEnabled={!!pushStatus.data?.enabled} />}

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Tabs value={category} onValueChange={(v) => { setCategory(v as NotificationCategory); setPage(1); }}>
          <TabsList>
            {CATEGORIES.map((c) => <TabsTrigger key={c} noPanel value={c}>{CATEGORY_LABELS[c]}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <Tabs value={tab} onValueChange={(v) => { setTab(v as 'all' | 'unread'); setPage(1); }}>
          <TabsList>
            <TabsTrigger noPanel value="all">모두</TabsTrigger>
            <TabsTrigger noPanel value="unread">읽지 않음</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {list.isLoading ? <LoadingRows rows={8} /> : list.error ? <ErrorState error={list.error} /> : !items.length ? (
        <EmptyState icon={Bell} title={tab === 'unread' ? '읽지 않은 알림이 없습니다' : '알림이 없습니다'} />
      ) : (
        <>
          {/* 선택 도구 막대: 선택하면 일괄 작업 버튼이 나타난다 (휴대폰에서는 화면 아래에 고정) */}
          <div
            className={cn(
              'mb-2 flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm',
              someSelected && 'sticky bottom-3 z-10 shadow-md sm:static sm:shadow-none',
            )}
          >
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="size-4"
                checked={allSelected}
                ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
                onChange={(e) => setSelected(e.target.checked ? new Set(items.map((n) => n.id)) : new Set())}
                aria-label="이 페이지 알림 모두 선택"
              />
              <span className="text-muted-foreground">{someSelected ? `${selected.size}개 선택` : '전체 선택'}</span>
            </label>
            {someSelected && (
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={() => bulkRead.mutate(selectedIds)} loading={bulkRead.isPending} disabled={selectedUnread === 0}>
                  <CheckCheck />읽음 처리
                </Button>
                <Button variant="ghost" size="sm" className="text-danger" onClick={() => setConfirm('selected')} disabled={bulkDelete.isPending}>
                  <Trash2 />삭제
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label="선택 해제" onClick={() => setSelected(new Set())}><X /></Button>
              </div>
            )}
          </div>

          <div className="space-y-4">
            {groups.map((g) => (
              <section key={g.group} aria-label={g.group}>
                <h2 className="mb-1.5 px-1 text-xs font-medium text-muted-foreground">{g.group}</h2>
                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {g.items.map((n) => {
                    const meta = TYPES[n.type] ?? { label: '시스템', icon: Bell };
                    const Icon = meta.icon;
                    const checked = selected.has(n.id);
                    const content = (
                      <>
                        <p className={cn('truncate text-sm', !n.readAt && 'font-semibold')}>{n.title}</p>
                        {n.body && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">{n.body}</p>}
                        <p className="mt-1 text-xs text-muted-foreground" title={formatDateTime(n.createdAt)}>{meta.label} · {timeAgo(n.createdAt)}</p>
                      </>
                    );
                    return (
                      <li key={n.id} className={cn('group flex items-start gap-3 px-3 py-3 transition-colors hover:bg-muted/40 sm:px-4', !n.readAt && 'bg-muted/30', checked && 'bg-accent/5')}>
                        <input
                          type="checkbox"
                          className="mt-2.5 size-4 shrink-0"
                          checked={checked}
                          onChange={(e) => toggle(n.id, e.target.checked)}
                          aria-label={`${n.title} 선택`}
                        />
                        <span className="mt-0.5 hidden size-8 shrink-0 items-center justify-center rounded-full border border-border bg-background sm:flex">
                          <Icon className="size-4" strokeWidth={1.75} />
                        </span>
                        <div className="min-w-0 flex-1">
                          {n.link ? (
                            <Link href={n.link} onClick={() => !n.readAt && read.mutate(n.id)} className="block focus-visible:outline-none focus-visible:underline">{content}</Link>
                          ) : content}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {!n.readAt && <span className="size-2 rounded-full bg-accent" aria-label="읽지 않음" />}
                          {!n.readAt && (
                            <Button variant="ghost" size="sm" onClick={() => read.mutate(n.id)} className="hidden opacity-70 group-hover:opacity-100 sm:inline-flex">읽음</Button>
                          )}
                          <Button variant="ghost" size="icon-sm" aria-label="알림 삭제" onClick={() => remove.mutate(n.id)} className="opacity-60 group-hover:opacity-100"><Trash2 /></Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          <Pagination page={page} totalPages={list.data!.totalPages} onChange={setPage} />
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'read' ? '읽은 알림을 모두 삭제할까요?' : `선택한 알림 ${selected.size}개를 삭제할까요?`}
        description={confirm === 'read' ? '모든 분류의 읽은 알림이 삭제됩니다. 읽지 않은 알림은 남습니다.' : '삭제한 알림은 되돌릴 수 없습니다.'}
        confirmLabel="삭제"
        onConfirm={async () => {
          if (confirm === 'read') await deleteRead.mutateAsync();
          else if (confirm === 'selected') await bulkDelete.mutateAsync(selectedIds);
        }}
      />
    </>
  );
}
