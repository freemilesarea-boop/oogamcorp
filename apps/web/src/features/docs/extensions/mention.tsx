'use client';
import Mention from '@tiptap/extension-mention';
import { mergeAttributes, ReactRenderer, type Editor, type Range } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { AlarmClock, CalendarDays, FileText } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export interface MentionItem {
  kind: 'user' | 'page' | 'date';
  id: string;
  label: string;
  /** 부서·경로 등 보조 설명 */
  sub?: string;
  icon?: string | null;
  /** kind 'date' (15단계): KST 'YYYY-MM-DD' · 'HH:mm' · 리마인더 */
  date?: string;
  time?: string | null;
  reminder?: boolean;
}

export interface MentionOptionsExtra {
  /** 입력어로 사람·문서 후보 찾기 */
  search: (query: string) => Promise<MentionItem[]> | MentionItem[];
  /** @문서 클릭 시 이동 */
  onOpenPage?: (id: string) => void;
}

interface MenuHandle {
  onKeyDown: (e: KeyboardEvent) => boolean;
}

const MentionMenu = forwardRef<MenuHandle, { items: MentionItem[]; command: (item: MentionItem) => void }>(function MentionMenu({ items, command }, ref) {
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setIndex(0), [items]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      if (!items.length) return false;
      if (e.key === 'ArrowDown') { setIndex((i) => (i + 1) % items.length); return true; }
      if (e.key === 'ArrowUp') { setIndex((i) => (i - 1 + items.length) % items.length); return true; }
      if (e.key === 'Enter' || e.key === 'Tab') { command(items[index]); return true; }
      return false;
    },
  }));
  return (
    <div ref={listRef} role="listbox" aria-label="사람·문서·날짜 언급" className="max-h-80 w-72 overflow-y-auto rounded-lg border border-border bg-background p-1 shadow-xl">
      {items.length === 0 ? (
        <p className="px-2 py-3 text-center text-xs text-muted-foreground">일치하는 사람·문서가 없습니다</p>
      ) : (
        items.map((item, i) => (
          <div key={`${item.kind}:${item.id}`}>
            {(i === 0 || items[i - 1]?.kind !== item.kind) && (
              <p className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">{item.kind === 'user' ? '사람' : item.kind === 'page' ? '문서' : '날짜'}</p>
            )}
            <button
              type="button"
              role="option"
              aria-selected={i === index}
              data-index={i}
              onMouseEnter={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => command(item)}
              className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', i === index && 'bg-muted')}
            >
              {item.kind === 'user' ? (
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{item.label.slice(0, 1)}</span>
              ) : item.kind === 'date' ? (
                <span className="flex size-6 shrink-0 items-center justify-center text-primary">{item.reminder ? <AlarmClock className="size-4" /> : <CalendarDays className="size-4" />}</span>
              ) : (
                <span className="flex size-6 shrink-0 items-center justify-center text-base">{item.icon || <FileText className="size-4 text-muted-foreground" />}</span>
              )}
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.label || '제목 없음'}</span>
                {item.sub && <span className="block truncate text-xs text-muted-foreground">{item.sub}</span>}
              </span>
            </button>
          </div>
        ))
      )}
    </div>
  );
});

/**
 * '@' 로 사람 또는 문서 언급.
 *  - 사람: 저장 시 서버가 처음 언급된 사람에게 알림 (문서를 볼 수 있는 사람만)
 *  - 문서: 클릭하면 이동, 대상 문서에는 '이 문서를 언급한 문서(백링크)'로 표시
 * 노드 JSON: { type: 'mention', attrs: { id, label, kind } }
 */
export const DocMention = Mention.extend<MentionOptionsExtra & Record<string, unknown>>({
  addAttributes() {
    return {
      ...this.parent?.(),
      kind: {
        default: 'user',
        parseHTML: (el: HTMLElement) => (el.getAttribute('data-kind') === 'page' ? 'page' : 'user'),
        renderHTML: (attrs: { kind?: string }) => ({ 'data-kind': attrs.kind === 'page' ? 'page' : 'user' }),
      },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const isPage = node.attrs.kind === 'page';
    const label = node.attrs.label ?? '';
    if (isPage) {
      return ['a', mergeAttributes({ class: 'mention mention-page', href: `/admin/docs/${node.attrs.id}` }, HTMLAttributes), `📄 ${label || '제목 없음'}`];
    }
    return ['span', mergeAttributes({ class: 'mention mention-user' }, HTMLAttributes), `@${label}`];
  },
  renderText({ node }) {
    return node.attrs.kind === 'page' ? (node.attrs.label ?? '') : `@${node.attrs.label ?? ''}`;
  },
  addProseMirrorPlugins() {
    const onOpenPage = (this.options as MentionOptionsExtra).onOpenPage;
    const parent = this.parent?.() ?? [];
    const click = new Plugin({
      key: new PluginKey('docMentionClick'),
      props: {
        handleClickOn: (_view, _pos, node, _nodePos, event) => {
          if (node.type.name !== this.name || node.attrs.kind !== 'page' || !onOpenPage) return false;
          event.preventDefault();
          onOpenPage(String(node.attrs.id));
          return true;
        },
      },
    });
    return [...parent, click];
  },
});

/** 에디터용 구성 */
export function buildMention(opts: MentionOptionsExtra) {
  return DocMention.configure({
    search: opts.search,
    onOpenPage: opts.onOpenPage,
    deleteTriggerWithBackspace: true,
    suggestion: {
      char: '@',
      pluginKey: new PluginKey('docMention'),
      allowSpaces: false,
      items: ({ query }: { query: string }) => opts.search(query),
      command: ({ editor, range, props }: { editor: Editor; range: Range; props: MentionItem }) => {
        if (props.kind === 'date' && props.date) {
          editor.chain().focus().deleteRange(range).insertDateMention({ date: props.date, time: props.time ?? null, reminder: !!props.reminder }).run();
          return;
        }
        // 뒤에 공백을 하나 넣어 계속 입력하기 쉽게
        editor
          .chain()
          .focus()
          .insertContentAt(range, [
            { type: 'mention', attrs: { id: props.id, label: props.label || '제목 없음', kind: props.kind } },
            { type: 'text', text: ' ' },
          ])
          .run();
      },
      render: () => {
        let renderer: ReactRenderer<MenuHandle> | null = null;
        let container: HTMLDivElement | null = null;
        const place = (props: SuggestionProps<MentionItem, MentionItem>) => {
          const rect = props.clientRect?.();
          if (!rect || !container) return;
          const below = window.innerHeight - rect.bottom > 340;
          container.style.left = `${Math.min(rect.left, window.innerWidth - 300)}px`;
          container.style.top = below ? `${rect.bottom + 6}px` : `${Math.max(8, rect.top - 330)}px`;
        };
        return {
          onStart: (props: SuggestionProps<MentionItem, MentionItem>) => {
            container = document.createElement('div');
            container.style.position = 'fixed';
            container.style.zIndex = '70';
            document.body.appendChild(container);
            renderer = new ReactRenderer(MentionMenu, { props: { items: props.items, command: props.command }, editor: props.editor });
            container.appendChild(renderer.element);
            place(props);
          },
          onUpdate: (props: SuggestionProps<MentionItem, MentionItem>) => {
            renderer?.updateProps({ items: props.items, command: props.command });
            place(props);
          },
          onKeyDown: (props: SuggestionKeyDownProps) => {
            if (props.event.key === 'Escape') {
              container?.remove();
              container = null;
              return true;
            }
            return renderer?.ref?.onKeyDown(props.event) ?? false;
          },
          onExit: () => {
            renderer?.destroy();
            container?.remove();
            renderer = null;
            container = null;
          },
        };
      },
    },
  });
}

/** 읽기 전용(미리보기)용: 검색 없이 렌더링만 */
export const MentionView = DocMention.configure({ search: () => [] });
