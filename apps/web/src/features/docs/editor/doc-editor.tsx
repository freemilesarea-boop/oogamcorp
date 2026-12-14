'use client';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, ApiError, apiGet, type Paginated } from '@/lib/api';
import { useDirectory, type DirectoryUser } from '@/lib/directory';
import { buildExtensions, type CollabProvider } from '../extensions';
import type { MentionItem } from '../extensions/mention';
import { slashItems } from '../extensions/slash-command';
import { uploadFile, type DocJson, type DocListItem } from '../api';
import { BLOCK_ANCHOR_PREFIX } from '../extensions/block-attrs';
import { BlockMenu, type BlockMenuState } from './block-menu';
import { DocBubbleMenu } from './bubble-menu';
import { TableMenu } from './table-menu';
import { EditorToolbar, LinkDialog } from './toolbar';

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'conflict'; currentVersion?: number }
  | { kind: 'error'; message: string };

const AUTOSAVE_MS = 1500;

interface Props {
  pageId: string;
  content: DocJson | null;
  version: number;
  editable: boolean;
  /** 실시간 협업 모드 (지정 시 REST 본문 저장을 하지 않음 — 협업 서버가 영속화) */
  collab: { provider: CollabProvider; user: { name: string; color: string } } | null;
  onStatus: (s: SaveStatus) => void;
  /** 충돌 해결 시 덮어쓰기 요청 신호 (값이 바뀌면 currentVersion 기준으로 강제 저장) */
  overwrite?: { version: number; nonce: number } | null;
}

/**
 * Tiptap 문서 에디터.
 * REST 모드: 1.5초 디바운스 자동 저장(PUT /documents/:id/content, baseVersion 낙관적 동시성) → 409 시 충돌 상태.
 * 협업 모드: Collaboration/CollaborationCursor + HocuspocusProvider (Yjs). 저장은 협업 서버가 담당.
 */
export function DocEditor({ pageId, content, version, editable, collab, onStatus, overwrite }: Props) {
  const versionRef = useRef(version);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const blockedRef = useRef(false); // 충돌 상태에서는 자동 저장 중지
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const isCollab = !!collab;
  const router = useRouter();
  const directory = useDirectory();
  const usersRef = useRef<DirectoryUser[]>([]);
  usersRef.current = directory.data ?? [];
  const mention = useMemo(() => ({
    search: (query: string) => searchMentions(query, usersRef.current, pageId),
    onOpenPage: (id: string) => router.push(`/admin/docs/${id}`),
  }), [pageId, router]);

  const save = useCallback(async (opts: { keepalive?: boolean; baseVersion?: number } = {}) => {
    const editor = editorRef.current;
    if (!editor || isCollab) return;
    if (savingRef.current) {
      pendingRef.current = true;
      return;
    }
    savingRef.current = true;
    dirtyRef.current = false;
    onStatusRef.current({ kind: 'saving' });
    try {
      const res = await api<{ version: number }>(`/documents/${pageId}/content`, {
        method: 'PUT',
        json: { content: editor.getJSON(), baseVersion: opts.baseVersion ?? versionRef.current },
        keepalive: opts.keepalive,
      });
      versionRef.current = res.version;
      blockedRef.current = false;
      onStatusRef.current(dirtyRef.current ? { kind: 'dirty' } : { kind: 'saved', at: new Date() });
    } catch (e) {
      dirtyRef.current = true;
      if (e instanceof ApiError && e.status === 409) {
        blockedRef.current = true;
        onStatusRef.current({ kind: 'conflict', currentVersion: (e.body as { currentVersion?: number } | undefined)?.currentVersion });
      } else {
        onStatusRef.current({ kind: 'error', message: (e as Error).message });
        // 네트워크/서버 오류는 잠시 후 재시도
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => void save(), 5000);
      }
    } finally {
      savingRef.current = false;
      if (pendingRef.current && !blockedRef.current) {
        pendingRef.current = false;
        void save();
      }
    }
  }, [pageId, isCollab]);

  const schedule = useCallback(() => {
    if (isCollab) return;
    dirtyRef.current = true;
    if (blockedRef.current) return;
    onStatusRef.current({ kind: 'dirty' });
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void save(), AUTOSAVE_MS);
  }, [isCollab, save]);

  const openUpload = useCallback((kind: 'image' | 'file') => (kind === 'image' ? imageInput : fileInput).current?.click(), []);
  const [blockMenu, setBlockMenu] = useState<BlockMenuState | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const openBlockMenu = useCallback((pos: number, r: DOMRect) => setBlockMenu({ pos, anchor: { left: r.left, top: r.top, bottom: r.bottom } }), []);
  const closeBlockMenu = useCallback(() => setBlockMenu(null), []);

  const extensions = useMemo(
    () => buildExtensions({
      collab: collab ?? undefined,
      getSlashItems: editable ? () => slashItems(openUpload) : undefined,
      mention: editable ? mention : { search: () => [], onOpenPage: mention.onOpenPage },
      blocks: { blockMenu: editable ? openBlockMenu : undefined, onOpenPage: mention.onOpenPage },
    }),
    // 확장 구성은 모드가 바뀔 때만 다시 만든다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collab?.provider, editable],
  );

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions,
      // 협업 모드에서는 Yjs 문서가 내용의 원천이다
      content: collab ? undefined : (content ?? { type: 'doc', content: [] }),
      editorProps: {
        attributes: { class: 'doc-prose', 'aria-label': '문서 본문', role: 'textbox', 'aria-multiline': 'true' },
        handleDrop: (_view, event) => {
          const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
          if (!files.length || !editable) return false;
          event.preventDefault();
          void handleFiles(files);
          return true;
        },
        handleKeyDown: (_view, event) => {
          // Ctrl/⌘+K: 링크
          if (editable && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            setLinkOpen(true);
            return true;
          }
          return false;
        },
        handlePaste: (_view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          if (!files.length || !editable) return false;
          void handleFiles(files);
          return true;
        },
      },
      onUpdate: ({ transaction }) => {
        if (!editable || !transaction.docChanged) return;
        schedule();
      },
    },
    [extensions],
  );
  editorRef.current = editor;

  async function handleFiles(files: File[], kind?: 'image' | 'file') {
    const ed = editorRef.current;
    if (!ed) return;
    for (const file of files) {
      const id = toast.loading(`${file.name} 업로드 중…`);
      try {
        const up = await uploadFile(file, pageId);
        const asImage = kind === 'image' || (kind === undefined && file.type.startsWith('image/'));
        if (asImage) ed.chain().focus().setImage({ src: up.url, alt: up.originalName, title: up.originalName }).run();
        else ed.chain().focus().setFileAttachment({ href: up.url, name: up.originalName, size: up.size, mime: up.mimeType }).run();
        toast.success('업로드했습니다.', { id });
      } catch (e) {
        toast.error((e as Error).message, { id });
      }
    }
  }

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  // 블록 링크(#blk-xxxx)로 들어오면 해당 블록으로 스크롤 (협업 모드는 내용이 늦게 오므로 잠시 재시도)
  useEffect(() => {
    if (!editor || typeof window === 'undefined') return;
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (!hash.startsWith(BLOCK_ANCHOR_PREFIX)) return;
    let tries = 0;
    const timer = setInterval(() => {
      const el = document.getElementById(hash);
      if (el || ++tries > 20) clearInterval(timer);
      if (el) {
        el.scrollIntoView({ block: 'center' });
        el.classList.add('doc-block-flash');
        setTimeout(() => el.classList.remove('doc-block-flash'), 2000);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [editor]);

  // 충돌 해결: 현재 서버 버전을 기준으로 내 내용 덮어쓰기
  useEffect(() => {
    if (!overwrite) return;
    blockedRef.current = false;
    versionRef.current = overwrite.version;
    void save({ baseVersion: overwrite.version });
  }, [overwrite, save]);

  // 페이지 이탈 시 미저장 내용 저장 + 경고
  useEffect(() => {
    if (isCollab) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current || savingRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      if (timerRef.current) clearTimeout(timerRef.current);
      if (dirtyRef.current && !blockedRef.current) void save({ keepalive: true });
    };
  }, [isCollab, save]);

  if (!editor) return <div className="doc-prose animate-pulse text-muted-foreground" aria-busy="true">불러오는 중…</div>;

  return (
    <div>
      {editable && <EditorToolbar editor={editor} onUpload={openUpload} collab={!!collab} />}
      <EditorContent editor={editor} />
      {editable && (
        <>
          <DocBubbleMenu editor={editor} onLink={() => setLinkOpen(true)} />
          <TableMenu editor={editor} />
          {blockMenu && <BlockMenu editor={editor} state={blockMenu} onClose={closeBlockMenu} />}
          <LinkDialog editor={editor} open={linkOpen} onOpenChange={setLinkOpen} />
        </>
      )}
      <input ref={imageInput} type="file" accept="image/*" hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void handleFiles(f, 'image'); }} />
      <input ref={fileInput} type="file" hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void handleFiles(f, 'file'); }} />
    </div>
  );
}

/** @ 입력 후보: 사람(디렉터리) 최대 6명 + 문서(검색) 최대 6개 */
async function searchMentions(query: string, users: DirectoryUser[], currentPageId: string): Promise<MentionItem[]> {
  const q = query.trim().toLowerCase();
  const people: MentionItem[] = users
    .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().startsWith(q))
    .slice(0, 6)
    .map((u) => ({ kind: 'user', id: u.id, label: u.name, sub: [u.department?.name, u.title].filter(Boolean).join(' · ') || u.email }));
  let pages: MentionItem[] = [];
  try {
    const res = await apiGet<Paginated<DocListItem>>('/documents', { q: query.trim() || undefined, pageSize: 7, templates: 'false', sort: 'updatedAt' });
    pages = res.items
      .filter((p) => p.id !== currentPageId)
      .slice(0, 6)
      .map((p) => ({ kind: 'page', id: p.id, label: p.title || '제목 없음', icon: p.icon, sub: p.path.join(' / ') || undefined }));
  } catch {
    /* 문서 검색 실패 시 사람만 */
  }
  return [...people, ...pages];
}

/** 읽기 전용 렌더링 (버전 미리보기 등) */
export function DocPreview({ content }: { content: unknown }) {
  const extensions = useMemo(() => buildExtensions(), []);
  const editor = useEditor({ immediatelyRender: false, editable: false, extensions, content: (content as DocJson) ?? { type: 'doc', content: [] } }, [content]);
  if (!editor) return null;
  return <EditorContent editor={editor} />;
}
