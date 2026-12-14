'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, Loader2, Maximize2, MessageSquare, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { apiGet } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { cn, timeAgo } from '@/lib/utils';
import { atLeast, useDocument, type DocumentDetail } from '@/features/docs/api';
import { DocEditor, type SaveStatus } from '@/features/docs/editor/doc-editor';
import { COLLAB_URL, useCollab } from '@/features/docs/editor/use-collab';
import { useDocSync } from '@/features/docs/editor/use-doc-sync';
import { userColor } from '@/features/docs/extensions';
import { CommentsPanel } from '@/features/docs/panels/comments-panel';
import '@/features/docs/editor/editor.css';
import { ensureRowPage, useDatabase, useDbMutations, useRow } from './api';
import { CellEditor } from './cells';
import { PropIcon } from './prop-icon';

interface ActivityEntry { id: string; action: string; createdAt: string; actor: { id: string; name: string } | null; changes: Record<string, unknown> | null }
const ACTION_LABEL: Record<string, string> = { 'row.created': '생성', 'row.updated': '수정', 'row.deleted': '삭제', 'row.page_created': '본문 생성' };

/** 행 페이지 전체 화면 주소 */
export const rowPageHref = (databaseId: string, rowId: string) => `/admin/databases/${databaseId}/rows/${rowId}`;

/**
 * 행 페이지: 위에는 속성, 아래에는 공동 편집 본문(문서 모델 재사용), 댓글·변경 이력.
 * mode=peek 는 오른쪽 사이드 패널, full 은 전체 페이지.
 */
export function RowPage({ databaseId, rowId, mode, onClose }: { databaseId: string; rowId: string; mode: 'peek' | 'full'; onClose?: () => void }) {
  const db = useDatabase(databaseId);
  const mutations = useDbMutations(databaseId);
  const row = useRow(databaseId, rowId);
  const [tab, setTab] = useState<'comments' | 'activity'>('comments');
  const activity = useQuery({
    queryKey: ['databases', databaseId, 'rows', 'activity', rowId],
    enabled: tab === 'activity',
    queryFn: () => apiGet<ActivityEntry[]>(`/databases/${databaseId}/rows/${rowId}/activity`),
  });

  if (db.isLoading || row.isLoading) return <div className="p-4"><LoadingRows rows={6} /></div>;
  if (db.error) return <div className="p-4"><ErrorState error={db.error} /></div>;
  if (row.isError || !row.data || !db.data) return <p className="p-4 text-sm text-muted-foreground">행을 찾을 수 없거나 삭제되었습니다.</p>;

  const properties = db.data.properties;
  const canEdit = db.data.access.canEdit;
  const title = properties.find((p) => p.type === 'TITLE');
  const others = properties.filter((p) => p.type !== 'TITLE');
  const r = row.data;
  const save = (pid: string, v: unknown) => mutations.updateCells.mutate({ rowId, cells: { [pid]: v } }, { onSuccess: () => { void row.refetch(); void activity.refetch(); } });

  return (
    <div className={cn('min-w-0', mode === 'full' ? 'mx-auto max-w-3xl' : 'p-4 sm:p-6')}>
      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        {mode === 'full' ? (
          <Link href={db.data.parentPageId ? `/admin/docs/db/${databaseId}` : `/admin/databases/${databaseId}`} className="inline-flex min-w-0 items-center gap-1 hover:text-foreground">
            <ChevronLeft className="size-4 shrink-0" /><span className="truncate">{db.data.icon ? `${db.data.icon} ` : ''}{db.data.name}</span>
          </Link>
        ) : (
          <>
            <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="닫기"><X /></Button>
            <Link href={rowPageHref(databaseId, rowId)} className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted hover:text-foreground"><Maximize2 className="size-3.5" />전체 페이지로 열기</Link>
            <span className="ml-auto truncate text-xs">{db.data.name}</span>
          </>
        )}
      </div>

      {title && (
        <div className="mb-3 text-2xl font-semibold [&_button]:text-2xl [&_input]:h-10 [&_input]:text-2xl">
          <CellEditor prop={title} value={r.cells[title.id]} rowId={r.id} editable={canEdit} onChange={(v) => save(title.id, v)} />
        </div>
      )}
      <dl className="grid gap-x-4 gap-y-1 border-b border-border pb-4 sm:grid-cols-[10rem_1fr]" aria-label="속성">
        {others.map((p) => (
          <div key={p.id} className="contents">
            <dt className="flex items-center gap-1.5 py-1 text-sm text-muted-foreground"><PropIcon type={p.type} /><span className="truncate">{p.name}</span></dt>
            <dd className="min-w-0 text-sm">
              <CellEditor prop={p} value={r.cells[p.id]} rowId={r.id} editable={canEdit} onChange={(v) => save(p.id, v)} />
            </dd>
          </div>
        ))}
      </dl>

      <RowBody databaseId={databaseId} rowId={rowId} pageId={r.pageId ?? null} canEdit={canEdit} />

      <section className="mt-8 border-t border-border pt-4">
        <div className="mb-3 flex items-center gap-1" role="tablist" aria-label="행 정보">
          <button type="button" role="tab" aria-selected={tab === 'comments'} onClick={() => setTab('comments')} className={cn('inline-flex items-center gap-1 rounded px-2 py-1 text-sm', tab === 'comments' ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60')}>
            <MessageSquare className="size-3.5" />댓글
          </button>
          <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')} className={cn('rounded px-2 py-1 text-sm', tab === 'activity' ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60')}>변경 이력</button>
        </div>
        {tab === 'comments' ? (
          <CommentsPanel targetType="DATABASE_ROW" targetId={rowId} canComment />
        ) : (
          <ul className="space-y-1.5 text-xs text-muted-foreground">
            {(activity.data ?? []).map((a) => (
              <li key={a.id}>
                <span className="font-medium text-foreground">{a.actor?.name ?? '시스템'}</span>님이 {ACTION_LABEL[a.action] ?? a.action}
                {a.action === 'row.updated' && a.changes && <> · {Object.keys(a.changes).filter((k) => k !== 'databaseId').join(', ')}</>}
                <span className="ml-1">· {timeAgo(a.createdAt)}</span>
              </li>
            ))}
            {activity.data?.length === 0 && <li>이력이 없습니다.</li>}
          </ul>
        )}
      </section>

      {canEdit && (
        <div className="mt-6 flex justify-end">
          <Button variant="ghost" className="text-danger" onClick={() => {
            if (!window.confirm('이 행을 삭제할까요? 본문도 함께 삭제됩니다.')) return;
            mutations.deleteRow.mutate(rowId, { onSuccess: onClose });
          }}><Trash2 />행 삭제</Button>
        </div>
      )}
    </div>
  );
}

/** 본문: 행 페이지가 없으면 편집 권한자가 열 때 만든다 */
function RowBody({ databaseId, rowId, pageId, canEdit }: { databaseId: string; rowId: string; pageId: string | null; canEdit: boolean }) {
  const can = useCan();
  const ensure = useQuery({
    queryKey: ['databases', databaseId, 'rows', rowId, 'page'],
    enabled: !pageId && canEdit && can('docs.write'),
    staleTime: Infinity,
    queryFn: () => ensureRowPage(databaseId, rowId),
  });
  const id = pageId ?? ensure.data?.pageId ?? null;
  if (!can('docs.read')) return <p className="py-6 text-sm text-muted-foreground">본문을 볼 권한이 없습니다.</p>;
  if (!id) {
    if (ensure.isLoading) return <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />본문을 준비하는 중…</div>;
    return <p className="py-6 text-sm text-muted-foreground">{canEdit ? '본문을 만들 수 없습니다.' : '아직 본문이 없습니다.'}</p>;
  }
  return <RowBodyDoc pageId={id} />;
}

function RowBodyDoc({ pageId }: { pageId: string }) {
  const doc = useDocument(pageId);
  if (doc.isLoading) return <div className="py-6"><LoadingRows rows={3} /></div>;
  if (doc.isError || !doc.data) return <p className="py-6 text-sm text-muted-foreground">본문을 불러올 수 없습니다.</p>;
  return <RowBodyEditor key={pageId} doc={doc.data} />;
}

function RowBodyEditor({ doc }: { doc: DocumentDetail }) {
  const me = useMe();
  const can = useCan();
  const cursorUser = { name: me.user.name, color: userColor(me.user.id) };
  const hp = useCollab(doc.id, !!COLLAB_URL);
  const ds = useDocSync(doc.id, !COLLAB_URL, cursorUser);
  const provider = COLLAB_URL ? (hp.provider ? { document: hp.provider.document, awareness: hp.provider.awareness } : null) : ds.provider;
  const status = COLLAB_URL ? hp.status : ds.status;
  const readOnly = COLLAB_URL ? false : ds.readOnly;
  const editable = atLeast(doc.access, 'EDIT') && can('docs.write') && !readOnly;
  const [, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const mode: 'collab' | 'rest' | 'pending' = provider ? 'collab' : status === 'connecting' ? 'pending' : 'rest';
  return (
    <div className="mt-4 min-h-32" aria-label="본문">
      {mode === 'pending' ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground" aria-busy="true"><Loader2 className="size-4 animate-spin" />본문을 여는 중…</div>
      ) : (
        <DocEditor
          key={mode}
          pageId={doc.id}
          content={doc.content}
          version={doc.version}
          editable={editable}
          collab={mode === 'collab' && provider ? { provider, user: cursorUser } : null}
          onStatus={setStatus}
        />
      )}
    </div>
  );
}

/** 사이드 피크: 화면 오른쪽에 행 페이지를 띄운다 (모바일은 전체 화면) */
export function RowPeek({ databaseId, rowId, onClose }: { databaseId: string; rowId: string | null; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!rowId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[data-radix-popper-content-wrapper]') && !(e.target instanceof HTMLElement && e.target.closest('.ProseMirror, input, textarea, [role="dialog"] [role="listbox"]'))) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rowId, onClose]);
  if (!rowId || !mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="행 페이지">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <div className="absolute inset-y-0 right-0 w-full overflow-y-auto border-l border-border bg-background shadow-2xl sm:max-w-2xl">
        <RowPage key={rowId} databaseId={databaseId} rowId={rowId} mode="peek" onClose={onClose} />
      </div>
    </div>,
    document.body,
  );
}
