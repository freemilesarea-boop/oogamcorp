'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { MousePointerClick, Settings2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { kstToday, ymd } from './date-parse';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
import { markdownToDoc } from './markdown';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    buttonBlock: {
      /** 버튼 블록 삽입 */
      insertButtonBlock: (attrs?: Partial<ButtonBlockAttrs>) => ReturnType;
    };
  }
}

export type ButtonAction = 'insert' | 'page';

export interface ButtonBlockAttrs {
  label: string;
  /** insert: 버튼 아래에 내용 넣기 · page: 하위 문서 만들기 */
  action: ButtonAction;
  /** 넣을 내용 (마크다운) */
  template: string;
  /** page 동작에서 새 문서 제목 */
  pageTitle: string;
}

export interface ButtonBlockOptions {
  pageId: string | null;
  currentUserName: string | null;
  onOpenPage?: (id: string) => void;
}

const DEFAULTS: ButtonBlockAttrs = {
  label: '할 일 추가',
  action: 'insert',
  template: '- [ ] {{오늘}} ',
  pageTitle: '{{오늘}} 회의록',
};

/** {{오늘}} {{지금}} {{나}} 치환 */
export function applyButtonVars(text: string, userName: string | null, now: Date = new Date()): string {
  const t = kstToday(now);
  const today = ymd(t.y, t.m, t.d);
  const k = new Date(now.getTime() + 9 * 3600_000);
  const hm = `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`;
  return text
    .replace(/\{\{\s*오늘\s*\}\}/g, `${t.m}월 ${t.d}일 (${WEEKDAYS[new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay()]})`)
    .replace(/\{\{\s*날짜\s*\}\}/g, today)
    .replace(/\{\{\s*지금\s*\}\}/g, `${today} ${hm}`)
    .replace(/\{\{\s*나\s*\}\}/g, userName ?? '');
}

const str = (v: unknown, max: number, fallback: string) => (typeof v === 'string' ? v.slice(0, max) : fallback);

/**
 * 15단계: 버튼 블록. 누르면 정해 둔 내용을 버튼 아래에 넣거나, 하위 문서를 새로 만든다.
 * 노드 JSON: { type: 'buttonBlock', attrs: { label, action, template, pageTitle } }
 */
export const ButtonBlock = Node.create<ButtonBlockOptions>({
  name: 'buttonBlock',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions() {
    return { pageId: null, currentUserName: null, onOpenPage: undefined };
  },
  addAttributes() {
    return {
      label: { default: DEFAULTS.label, parseHTML: (el) => str(el.getAttribute('data-label'), 60, DEFAULTS.label) },
      action: { default: 'insert', parseHTML: (el) => (el.getAttribute('data-action') === 'page' ? 'page' : 'insert') },
      template: { default: DEFAULTS.template, parseHTML: (el) => str(el.getAttribute('data-template'), 4000, '') },
      pageTitle: { default: DEFAULTS.pageTitle, parseHTML: (el) => str(el.getAttribute('data-page-title'), 200, '') },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="button-block"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const a = node.attrs as ButtonBlockAttrs;
    return [
      'div',
      mergeAttributes(
        { 'data-type': 'button-block', 'data-label': a.label, 'data-action': a.action, 'data-template': a.template, 'data-page-title': a.pageTitle },
        { class: HTMLAttributes.class },
      ),
      a.label,
    ];
  },
  renderText() {
    return '';
  },
  addCommands() {
    return {
      insertButtonBlock:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { ...DEFAULTS, ...attrs } }),
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ButtonBlockView, {
      stopEvent: ({ event }) => {
        const t = event.target as HTMLElement | null;
        if (t?.closest('[data-drag-handle]')) return false;
        return !!t?.closest('[data-button-ui]');
      },
    });
  },
});

function ButtonBlockView({ node, editor, getPos, updateAttributes, extension, selected }: NodeViewProps) {
  const a = node.attrs as ButtonBlockAttrs;
  const opts = extension.options as ButtonBlockOptions;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const editable = editor.isEditable;

  const run = async () => {
    if (busy) return;
    if (a.action === 'insert') {
      if (!editable) {
        toast.info('편집할 수 있는 사람만 버튼을 쓸 수 있습니다.');
        return;
      }
      const pos = typeof getPos === 'function' ? getPos() : null;
      if (typeof pos !== 'number') return;
      const doc = markdownToDoc(applyButtonVars(a.template || '', opts.currentUserName));
      // 버튼 바로 아래(이미 넣은 내용이 있으면 그 아래로 쌓이도록 버튼 다음 위치)에 넣는다
      editor.chain().focus().insertContentAt(pos + node.nodeSize, doc.content ?? []).run();
      return;
    }
    if (!opts.pageId) return;
    setBusy(true);
    const t = toast.loading('문서를 만드는 중…');
    try {
      const title = applyButtonVars(a.pageTitle || '제목 없음', opts.currentUserName).slice(0, 300);
      const page = await apiPost<{ id: string; version?: number }>('/documents', { title, parentId: opts.pageId });
      if (a.template.trim()) {
        const content = markdownToDoc(applyButtonVars(a.template, opts.currentUserName));
        await api(`/documents/${page.id}/content`, { method: 'PUT', json: { content, baseVersion: page.version ?? 1 } });
      }
      toast.success(`‘${title}’ 문서를 만들었습니다.`, { id: t });
      opts.onOpenPage?.(page.id);
    } catch (e) {
      toast.error((e as Error).message, { id: t });
    } finally {
      setBusy(false);
    }
  };

  return (
    <NodeViewWrapper className={cn('button-block my-2', selected && 'rounded-md ring-2 ring-primary/30')}>
      <div data-button-ui contentEditable={false} className="flex flex-wrap items-center gap-2">
        {editable && <span data-drag-handle draggable className="cursor-grab select-none px-0.5 text-muted-foreground" aria-hidden>⋮⋮</span>}
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-60"
        >
          <MousePointerClick className="size-4" /> {a.label || '버튼'}
        </button>
        {editable && (
          <button type="button" onClick={() => setEditing((v) => !v)} aria-label="버튼 설정" className="rounded p-1 text-muted-foreground hover:bg-muted">
            <Settings2 className="size-4" />
          </button>
        )}
      </div>
      {editing && editable && (
        <div data-button-ui contentEditable={false} className="mt-2 max-w-lg space-y-2 rounded-lg border border-border bg-background p-3 text-sm shadow-sm">
          <div className="flex items-center justify-between">
            <span className="font-medium">버튼 설정</span>
            <button type="button" aria-label="닫기" onClick={() => setEditing(false)} className="rounded p-0.5 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs text-muted-foreground">버튼 이름</span>
            <input value={a.label} maxLength={60} onChange={(e) => updateAttributes({ label: e.target.value })} className="w-full rounded-md border border-border bg-background px-2 py-1" />
          </label>
          <div>
            <span className="mb-1 block text-xs text-muted-foreground">누르면</span>
            <div className="flex gap-3">
              <label className="flex items-center gap-1.5"><input type="radio" checked={a.action === 'insert'} onChange={() => updateAttributes({ action: 'insert' })} /> 버튼 아래에 내용 넣기</label>
              <label className="flex items-center gap-1.5"><input type="radio" checked={a.action === 'page'} onChange={() => updateAttributes({ action: 'page' })} /> 하위 문서 만들기</label>
            </div>
          </div>
          {a.action === 'page' && (
            <label className="block">
              <span className="mb-1 block text-xs text-muted-foreground">새 문서 제목</span>
              <input value={a.pageTitle} maxLength={200} onChange={(e) => updateAttributes({ pageTitle: e.target.value })} className="w-full rounded-md border border-border bg-background px-2 py-1" />
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-xs text-muted-foreground">{a.action === 'page' ? '새 문서에 넣을 내용 (마크다운)' : '넣을 내용 (마크다운)'}</span>
            <textarea value={a.template} maxLength={4000} rows={4} onChange={(e) => updateAttributes({ template: e.target.value })} className="w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-xs" />
          </label>
          <p className="text-xs text-muted-foreground">쓸 수 있는 값: {'{{오늘}}'} (예: 12월 15일 (화)) · {'{{날짜}}'} (2026-12-15) · {'{{지금}}'} · {'{{나}}'} (누른 사람 이름). 예: <code>- [ ] </code> 할 일, <code>## </code> 제목</p>
        </div>
      )}
    </NodeViewWrapper>
  );
}
