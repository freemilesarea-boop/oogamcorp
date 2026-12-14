'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Database as DatabaseIcon, GripVertical, Link2, Lock, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ApiError, apiPost } from '@/lib/api';
import { useDatabase, useDatabases } from '@/features/databases/api';
import { DatabasePage } from '@/features/databases/database-page';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    inlineDatabase: {
      /** 인라인 데이터베이스 블록 삽입 */
      insertInlineDatabase: (attrs: InlineDatabaseAttrs) => ReturnType;
    };
  }
}

export interface InlineDatabaseAttrs {
  databaseId: string | null;
  /** 연결 보기 블록 id (블록 전용 뷰 구분). 문서 소속 인라인 DB 는 null */
  blockId: string | null;
  /** 기존 데이터베이스를 연결한 블록 */
  linked: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);

/**
 * 문서 본문 안의 데이터베이스 블록 (원자 노드).
 * 데이터는 노드 속성에 넣지 않고 id 만 저장한다 — 볼 권한이 없는 사람에게는 서버가 404 를 주고 잠금 표시만 보인다.
 */
export const InlineDatabase = Node.create({
  name: 'inlineDatabase',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      databaseId: { default: null, parseHTML: (el) => uuidOrNull(el.getAttribute('data-database-id')) },
      blockId: { default: null, parseHTML: (el) => uuidOrNull(el.getAttribute('data-block-id')) },
      linked: { default: false, parseHTML: (el) => el.getAttribute('data-linked') === 'true' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="inline-database"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(
        { 'data-type': 'inline-database', 'data-database-id': node.attrs.databaseId ?? '', 'data-block-id': node.attrs.blockId ?? '', 'data-linked': String(!!node.attrs.linked) },
        { class: HTMLAttributes.class },
      ),
      '데이터베이스',
    ];
  },
  addCommands() {
    return {
      insertInlineDatabase:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(InlineDatabaseView, {
      // 블록 안의 입력·버튼·메뉴는 에디터가 아닌 블록이 처리 (끌기 핸들은 제외)
      stopEvent: ({ event }) => {
        const t = event.target as HTMLElement | null;
        if (t?.closest('[data-drag-handle]')) return false;
        return !(event.type.startsWith('drag') || event.type === 'drop');
      },
    });
  },
});

function InlineDatabaseView({ node, editor, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const attrs = node.attrs as InlineDatabaseAttrs;
  const editable = editor.isEditable;
  return (
    <NodeViewWrapper
      contentEditable={false}
      data-type="inline-database"
      className={`group/idb relative my-4 rounded-lg ${selected ? 'ring-2 ring-foreground/20' : ''}`}
    >
      {editable && (
        <div className="absolute -left-7 top-1 flex flex-col items-center gap-0.5 opacity-0 transition-opacity group-hover/idb:opacity-100 focus-within:opacity-100">
          <span data-drag-handle draggable className="cursor-grab rounded p-0.5 text-muted-foreground hover:bg-muted" aria-label="블록 이동" title="끌어서 이동"><GripVertical className="size-4" /></span>
          <button type="button" onClick={() => deleteNode()} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-danger" aria-label="데이터베이스 블록 삭제" title="블록 삭제 (데이터베이스는 남습니다)"><Trash2 className="size-3.5" /></button>
        </div>
      )}
      {attrs.databaseId ? (
        <InlineDatabaseBody attrs={attrs} />
      ) : attrs.linked && editable ? (
        <LinkPicker blockId={attrs.blockId} onPick={(databaseId) => updateAttributes({ databaseId })} />
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground"><DatabaseIcon className="size-4" />연결된 데이터베이스가 없습니다.</div>
      )}
    </NodeViewWrapper>
  );
}

/** 접근 권한 확인 후 보기 렌더링. 권한이 없으면 내용 없이 잠금 표시 */
function InlineDatabaseBody({ attrs }: { attrs: InlineDatabaseAttrs }) {
  const db = useDatabase(attrs.databaseId!);
  const status = db.error instanceof ApiError ? db.error.status : (db.error as { status?: number } | null)?.status;
  if (db.isError && (status === 404 || status === 403)) return <LockedPlaceholder />;
  if (db.isError) return <div className="rounded-lg border border-border p-4 text-sm text-muted-foreground">데이터베이스를 불러오지 못했습니다.</div>;
  return (
    <div className="rounded-lg border border-transparent py-1">
      <DatabasePage id={attrs.databaseId!} embed={{ blockId: attrs.blockId, linked: attrs.linked }} />
    </div>
  );
}

export function LockedPlaceholder() {
  return (
    <div role="note" className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 p-4 text-sm text-muted-foreground">
      <Lock className="size-4 shrink-0" />
      이 데이터베이스를 볼 수 없습니다. 접근 권한이 필요하면 데이터베이스 관리자에게 요청하세요.
    </div>
  );
}

/** 기존 데이터베이스 연결: 고르면 이 블록 전용 표 보기를 만든다 */
function LinkPicker({ blockId, onPick }: { blockId: string | null; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useDatabases({ q: q.trim() || undefined, pageSize: 20 });
  const pick = async (id: string) => {
    setBusy(true);
    try {
      if (blockId) await apiPost(`/databases/${id}/views`, { name: '표', type: 'TABLE', blockId });
      onPick(id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Link2 className="size-4" />연결할 데이터베이스 선택</p>
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="데이터베이스 검색" aria-label="데이터베이스 검색" className="h-8 w-full rounded-md border border-border bg-transparent pl-8 pr-2 text-sm outline-none" autoFocus />
      </div>
      <ul className="max-h-60 overflow-y-auto" aria-busy={busy}>
        {(list.data?.items ?? []).map((d) => (
          <li key={d.id}>
            <button type="button" disabled={busy} onClick={() => void pick(d.id)} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50">
              <span aria-hidden>{d.icon || '🗂️'}</span>
              <span className="min-w-0 flex-1 truncate">{d.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{d.rowCount.toLocaleString()}개</span>
            </button>
          </li>
        ))}
        {list.data?.items.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">데이터베이스가 없습니다</li>}
        {list.isLoading && <li className="px-2 py-3 text-center text-xs text-muted-foreground">불러오는 중…</li>}
      </ul>
    </div>
  );
}
