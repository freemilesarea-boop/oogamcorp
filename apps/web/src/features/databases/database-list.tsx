'use client';
import { Database as DatabaseIcon, Import, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { timeAgo } from '@/lib/utils';
import { NotionImportDialog } from '@/features/docs/notion-import-dialog';
import { useBuiltinTemplates, useDatabaseLifecycle, useDatabases, useDatabaseTrash } from './api';
import { cn } from '@/lib/utils';

function CreateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState('');
  const templates = useBuiltinTemplates();
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/databases', {
      name: name.trim(), ...(icon.trim() ? { icon: icon.trim() } : {}), ...(description.trim() ? { description: description.trim() } : {}), ...(template ? { template } : {}),
    }),
    onSuccess: (db) => {
      void qc.invalidateQueries({ queryKey: ['databases'] });
      toast.success('데이터베이스를 만들었습니다.');
      router.push(`/admin/databases/${db.id}`);
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }} className="space-y-4">
          <DialogHeader>
            <DialogTitle>새 데이터베이스</DialogTitle>
            <DialogDescription>기본 워크스페이스에 만들어집니다. 템플릿을 고르면 속성·보기·행 템플릿이 함께 만들어집니다.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[5rem_1fr] gap-3">
            <Field label="아이콘" htmlFor="db-icon"><Input id="db-icon" value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={16} placeholder="📋" /></Field>
            <Field label="이름" htmlFor="db-name"><Input id="db-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required autoFocus /></Field>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-[13px] font-medium">시작 템플릿</legend>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {[{ key: '', name: '빈 데이터베이스', icon: '🗂️', description: '이름 속성과 표 보기' }, ...(templates.data ?? [])].map((t) => (
                <button
                  key={t.key || 'blank'}
                  type="button"
                  aria-pressed={template === t.key}
                  onClick={() => {
                    setTemplate(t.key);
                    if (t.key && !name.trim()) setName(t.name);
                    if (t.key && !icon.trim()) setIcon(t.icon);
                  }}
                  className={cn('rounded-md border p-2 text-left text-xs transition-colors', template === t.key ? 'border-foreground bg-muted' : 'border-border hover:bg-muted/50')}
                  title={t.description}
                >
                  <span className="block truncate text-sm font-medium"><span aria-hidden>{t.icon}</span> {t.name}</span>
                  <span className="line-clamp-2 text-muted-foreground">{t.description}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <Field label="설명 (선택)" htmlFor="db-desc"><Textarea id="db-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" loading={create.isPending}>만들기</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TrashDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const trash = useDatabaseTrash(open);
  const { restore } = useDatabaseLifecycle();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>휴지통</DialogTitle>
          <DialogDescription>삭제한 데이터베이스입니다. 복원하면 항목과 보기가 그대로 돌아옵니다.</DialogDescription>
        </DialogHeader>
        {trash.isLoading ? (
          <LoadingRows rows={3} />
        ) : trash.error ? (
          <ErrorState error={trash.error} />
        ) : !trash.data?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">휴지통이 비어 있습니다.</p>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto">
            {trash.data.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-2.5">
                <span aria-hidden className="text-lg">{d.icon || '🗂️'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{d.name}</span>
                  <span className="block text-xs text-muted-foreground">{d.rowCount.toLocaleString()}개 항목 · {d.workspace.name} · {timeAgo(d.deletedAt)} 삭제</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => restore.mutate(d.id)} loading={restore.isPending && restore.variables === d.id}><RotateCcw />복원</Button>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>닫기</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DatabaseList() {
  const can = useCan();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const list = useDatabases({ q: q.trim() || undefined, page, pageSize: 24 });
  const canWrite = can('databases.write');

  return (
    <>
      <PageHeader
        title="데이터베이스"
        description="표·보드·캘린더로 팀의 구조화된 정보를 관리하세요."
        actions={canWrite && (
          <>
            <Button variant="outline" onClick={() => setTrashOpen(true)}><Trash2 />휴지통</Button>
            <Button variant="outline" onClick={() => setImportOpen(true)}><Import />노션에서 가져오기</Button>
            <Button onClick={() => setOpen(true)}><Plus />새 데이터베이스</Button>
          </>
        )}
      />
      <NotionImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="이름 또는 설명 검색" aria-label="데이터베이스 검색" className="pl-9" />
      </div>
      {list.isLoading ? (
        <LoadingRows />
      ) : list.error ? (
        <ErrorState error={list.error} />
      ) : list.data && list.data.items.length === 0 ? (
        <EmptyState
          icon={DatabaseIcon}
          title={q ? '검색 결과가 없습니다' : '아직 데이터베이스가 없습니다'}
          description={q ? undefined : '콘텐츠 일정, 거래처 목록, 장비 관리 등 필요한 정보를 데이터베이스로 정리해 보세요.'}
          action={!q && canWrite ? <Button onClick={() => setOpen(true)}><Plus />새 데이터베이스</Button> : undefined}
        />
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {list.data?.items.map((d) => (
              <li key={d.id}>
                <Link href={`/admin/databases/${d.id}`} className="flex h-full flex-col rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/30 hover:bg-muted/30">
                  <span className="flex items-center gap-2 font-medium">
                    <span aria-hidden className="text-lg">{d.icon || '🗂️'}</span>
                    <span className="truncate">{d.name}</span>
                  </span>
                  {d.description && <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{d.description}</span>}
                  <span className="mt-auto pt-3 text-xs text-muted-foreground">
                    {d.rowCount.toLocaleString()}개 항목 · 속성 {d.propertyCount}개 · {d.workspace.name} · {timeAgo(d.updatedAt)} 수정
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} onChange={setPage} />}
        </>
      )}
      <CreateDialog open={open} onOpenChange={setOpen} />
      {canWrite && <TrashDialog open={trashOpen} onOpenChange={setTrashOpen} />}
    </>
  );
}
