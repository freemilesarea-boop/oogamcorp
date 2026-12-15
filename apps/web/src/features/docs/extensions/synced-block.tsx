'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, EditorContent, useEditor, type Editor, type Extensions, type NodeViewProps } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Copy, Loader2, Lock, Repeat2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError, apiGet, apiPost, apiPut } from '@/lib/api';
import { cn } from '@/lib/utils';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    syncedBlock: {
      /** 동기화 블록 노드 삽입 (이미 만들어진 블록 id) */
      insertSyncedBlock: (syncId: string) => ReturnType;
    };
  }
}

export interface SyncedBlockOptions {
  /** 지금 편집 중인 문서 (권한 판단 기준) */
  pageId: string | null;
  /** 블록 안쪽 편집기 확장 (동기화 블록·인라인 DB 제외) — 순환 참조를 피하려고 함수로 받는다 */
  nestedExtensions: (() => Extensions) | null;
}

interface SyncedBlockData {
  id: string;
  content: unknown;
  version: number;
  updatedAt: string;
  updatedBy: { id: string; name: string } | null;
  canEdit: boolean;
  source: { id: string; title: string; icon: string | null } | null;
  copies: number | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 다른 문서에 붙여 넣을 수 있는 동기화 블록 참조 텍스트 */
export const SYNC_REF_RE = /^\s*\[\[oogam-synced:([0-9a-f-]{36})\]\]\s*$/i;
export const syncRef = (id: string) => `[[oogam-synced:${id}]]`;
const SAVE_MS = 1000;
const POLL_MS = 6000;

/** 새 동기화 블록을 만들고 현재 위치에 넣는다. 선택한 내용이 있으면 그 내용으로 시작 */
export async function createSyncedBlock(editor: Editor, pageId: string) {
  const { from, to, empty } = editor.state.selection;
  const slice = empty ? null : editor.state.doc.slice(from, to).content.toJSON();
  const blocks = Array.isArray(slice) ? (slice as { type: string }[]).filter((n) => n.type !== 'text' && n.type !== 'syncedBlock' && n.type !== 'inlineDatabase') : [];
  const content = { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
  const t = toast.loading('동기화 블록을 만드는 중…');
  try {
    const res = await apiPost<SyncedBlockData>('/synced-blocks', { pageId, content });
    const chain = editor.chain().focus();
    if (blocks.length) chain.deleteRange({ from, to });
    chain.insertSyncedBlock(res.id).run();
    toast.success('동기화 블록을 만들었습니다. 블록 위 ‘복사’로 다른 문서에 붙여 넣으면 내용이 함께 바뀝니다.', { id: t });
  } catch (e) {
    toast.error((e as Error).message, { id: t });
  }
}

/**
 * 15단계: 동기화 블록. 내용은 서버(synced_blocks)에 한 벌만 두고, 노드에는 syncId 만 저장한다.
 * 여러 문서에 같은 블록을 넣으면 어디서 고치든 모두 같은 내용이 보인다 (볼·고칠 권한은 그 블록이 들어 있는 문서 기준).
 * 노드 JSON: { type: 'syncedBlock', attrs: { syncId } }
 */
export const SyncedBlock = Node.create<SyncedBlockOptions>({
  name: 'syncedBlock',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions() {
    return { pageId: null, nestedExtensions: null };
  },
  addAttributes() {
    return {
      syncId: {
        default: null,
        parseHTML: (el) => { const v = el.getAttribute('data-sync-id'); return v && UUID_RE.test(v) ? v : null; },
        renderHTML: (attrs) => ({ 'data-sync-id': attrs.syncId ?? '' }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="synced-block"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'synced-block' }), '동기화 블록'];
  },
  renderText({ node }) {
    return node.attrs.syncId ? syncRef(node.attrs.syncId) : '';
  },
  addCommands() {
    return {
      insertSyncedBlock:
        (syncId) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { syncId } }),
    };
  },
  addProseMirrorPlugins() {
    // "[[oogam-synced:<id>]]" 텍스트를 붙여 넣으면 동기화 블록으로
    return [
      new Plugin({
        key: new PluginKey('syncedBlockPaste'),
        props: {
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            const m = SYNC_REF_RE.exec(text);
            if (!m || !view.editable) return false;
            const node = view.state.schema.nodes.syncedBlock?.create({ syncId: m[1].toLowerCase() });
            if (!node) return false;
            view.dispatch(view.state.tr.replaceSelectionWith(node));
            return true;
          },
        },
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(SyncedBlockView, {
      stopEvent: ({ event }) => {
        const t = event.target as HTMLElement | null;
        if (t?.closest('[data-drag-handle]')) return false;
        return !!t?.closest('[data-synced-inner],[data-synced-bar]');
      },
    });
  },
});

function SyncedBlockView({ node, editor, extension, selected }: NodeViewProps) {
  const syncId = node.attrs.syncId as string | null;
  const opts = extension.options as SyncedBlockOptions;
  const [data, setData] = useState<SyncedBlockData | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const versionRef = useRef(0);
  const dirtyRef = useRef(false);
  const focusedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tries = useRef(0);

  const load = useCallback(async () => {
    if (!syncId || !opts.pageId) return;
    try {
      const res = await apiGet<SyncedBlockData>(`/synced-blocks/${syncId}`, { pageId: opts.pageId });
      setError(null);
      tries.current = 0;
      setData((prev) => (prev && prev.version === res.version && prev.canEdit === res.canEdit && prev.copies === res.copies ? prev : res));
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setError({ status, message: (e as Error).message });
    }
  }, [syncId, opts.pageId]);

  // 처음 불러오기 + 주기적으로 다른 문서의 변경 반영. 방금 붙여 넣어 아직 저장 전인 문서는 404 이므로 몇 번 더 시도
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible' || dirtyRef.current || focusedRef.current) return;
      if (error && error.status === 404 && tries.current++ > 5) return;
      void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load, error]);

  const canEdit = !!data?.canEdit && editor.isEditable;

  const save = useCallback(async (inner: Editor) => {
    if (!syncId || !opts.pageId) return;
    dirtyRef.current = false;
    setSaving('saving');
    try {
      const res = await apiPut<{ version: number; updatedAt: string }>(`/synced-blocks/${syncId}`, { pageId: opts.pageId, content: inner.getJSON(), baseVersion: versionRef.current });
      versionRef.current = res.version;
      setData((d) => (d ? { ...d, version: res.version, updatedAt: res.updatedAt, content: inner.getJSON() } : d));
      setSaving(dirtyRef.current ? 'saving' : 'saved');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        toast.warning((e as Error).message);
        dirtyRef.current = false;
        setSaving('idle');
        void load();
      } else {
        dirtyRef.current = true;
        setSaving('error');
        toast.error(`동기화 블록 저장 실패: ${(e as Error).message}`);
      }
    }
  }, [syncId, opts.pageId, load]);

  const inner = useEditor(
    {
      immediatelyRender: false,
      editable: false,
      extensions: opts.nestedExtensions?.() ?? [],
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
      editorProps: { attributes: { class: 'doc-prose synced-inner-prose', 'aria-label': '동기화 블록 내용' } },
      onFocus: () => { focusedRef.current = true; },
      onBlur: () => { focusedRef.current = false; },
      onUpdate: ({ editor: ed, transaction }) => {
        if (!transaction.docChanged || !ed.isEditable) return;
        dirtyRef.current = true;
        setSaving('saving');
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => void save(ed), SAVE_MS);
      },
    },
    [],
  );

  // 서버 내용 → 안쪽 편집기 (내가 고치는 중이 아닐 때만)
  useEffect(() => {
    if (!inner || !data) return;
    if (data.version === versionRef.current || dirtyRef.current) return;
    versionRef.current = data.version;
    inner.commands.setContent(data.content as object, false);
  }, [inner, data]);

  useEffect(() => {
    if (inner && inner.isEditable !== canEdit) inner.setEditable(canEdit, false);
  }, [inner, canEdit]);

  // 문서를 떠날 때 저장 안 된 내용은 바로 저장
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (dirtyRef.current && inner) void save(inner);
  }, [inner, save]);

  const copy = async () => {
    if (!syncId) return;
    try {
      await navigator.clipboard.writeText(syncRef(syncId));
      toast.success('복사했습니다. 다른 문서 본문에 붙여 넣으면(Ctrl/⌘+V) 같은 블록이 들어갑니다.');
    } catch {
      toast.error('클립보드에 복사하지 못했습니다.');
    }
  };

  return (
    <NodeViewWrapper className={cn('synced-block my-2 rounded-md border-2 border-dashed border-transparent transition-colors', 'hover:border-orange-300/70 focus-within:border-orange-400/80 dark:hover:border-orange-500/40', selected && 'border-orange-400/80')}>
      <div data-synced-bar contentEditable={false} className="flex items-center gap-2 px-2 pt-1 text-xs text-orange-700 dark:text-orange-300">
        <span data-drag-handle draggable className="inline-flex cursor-grab items-center gap-1 font-medium"><Repeat2 className="size-3.5" />동기화 블록</span>
        {data && (
          <span className="text-muted-foreground">
            {data.copies && data.copies > 1 ? `${data.copies}개 문서에서 동기화 중` : '이 문서에만 있음'}
            {data.source && data.source.id !== opts.pageId && (
              <> · 원본 <Link href={`/admin/docs/${data.source.id}`} className="underline underline-offset-2">{data.source.icon ? `${data.source.icon} ` : ''}{data.source.title || '제목 없음'}</Link></>
            )}
            {!data.canEdit && ' · 보기 전용'}
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {saving === 'saving' && <span className="text-muted-foreground">저장 중…</span>}
          {saving === 'saved' && <span className="text-muted-foreground">저장됨</span>}
          {saving === 'error' && <span className="text-red-600">저장 실패</span>}
          {syncId && (
            <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted" title="다른 문서에 붙여 넣을 수 있게 복사">
              <Copy className="size-3.5" /> 복사
            </button>
          )}
        </span>
      </div>
      <div data-synced-inner className="px-2 pb-1">
        {!syncId ? (
          <p className="py-2 text-sm text-muted-foreground">연결된 동기화 블록이 없습니다.</p>
        ) : error && !data ? (
          error.status === 404 && tries.current <= 5 ? (
            <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> 동기화 블록을 연결하는 중…</p>
          ) : (
            <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Lock className="size-4" /> {error.status === 404 || error.status === 403 ? '이 동기화 블록을 볼 수 없습니다.' : error.message}</p>
          )
        ) : !data ? (
          <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> 불러오는 중…</p>
        ) : (
          inner && <EditorContent editor={inner} />
        )}
      </div>
    </NodeViewWrapper>
  );
}
