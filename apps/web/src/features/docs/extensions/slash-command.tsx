'use client';
import { Extension, ReactRenderer, type Editor, type Range } from '@tiptap/react';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion';
import {
  ChevronRight, Code2, File, Heading1, Heading2, Heading3, Image as ImageIcon, List, ListChecks, ListOrdered, Megaphone, Minus, Quote, Table, Type,
} from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { SLASH_PROVIDERS, type SlashContext } from './slash-registry';
import { pushRecent, readRecent, searchSlashItems } from './slash-search';

/** 슬래시 메뉴 묶음 (표시 순서) */
export const SLASH_GROUPS = [
  { key: 'basic', label: '기본 블록' },
  { key: 'media', label: '미디어' },
  { key: 'database', label: '데이터베이스' },
  { key: 'advanced', label: '고급' },
] as const;
export type SlashGroup = (typeof SLASH_GROUPS)[number]['key'];
/** 기존 항목의 묶음 (지정이 없으면 기본 블록) */
const DEFAULT_GROUP: Record<string, SlashGroup> = { image: 'media', file: 'media', table: 'advanced', code: 'advanced' };

export interface SlashItem {
  key: string;
  title: string;
  description: string;
  keywords: string[];
  icon: typeof Type;
  run: (editor: Editor) => void;
  /** 메뉴 묶음 (기본값: 기본 블록) */
  group?: SlashGroup;
}

/** 블록 선택 항목. 이미지/파일은 업로드 콜백을 사용 */
export function slashItems(onUpload: (kind: 'image' | 'file') => void): SlashItem[] {
  const base: SlashItem[] = [
    { key: 'text', title: '텍스트', description: '일반 문단', keywords: ['text', 'paragraph', '본문', '문단'], icon: Type, run: (e) => e.chain().focus().setParagraph().run() },
    { key: 'h1', title: '제목 1', description: '큰 제목', keywords: ['h1', 'heading', '제목'], icon: Heading1, run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
    { key: 'h2', title: '제목 2', description: '중간 제목', keywords: ['h2', 'heading', '제목'], icon: Heading2, run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
    { key: 'h3', title: '제목 3', description: '작은 제목', keywords: ['h3', 'heading', '제목'], icon: Heading3, run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
    { key: 'bullet', title: '글머리 기호 목록', description: '순서 없는 목록', keywords: ['bullet', 'list', 'ul', '목록'], icon: List, run: (e) => e.chain().focus().toggleBulletList().run() },
    { key: 'ordered', title: '번호 목록', description: '순서 있는 목록', keywords: ['number', 'ordered', 'ol', '번호'], icon: ListOrdered, run: (e) => e.chain().focus().toggleOrderedList().run() },
    { key: 'task', title: '체크리스트', description: '할 일 목록', keywords: ['todo', 'task', 'check', '체크', '할일'], icon: ListChecks, run: (e) => e.chain().focus().toggleTaskList().run() },
    { key: 'toggle', title: '토글', description: '접고 펼치는 블록', keywords: ['toggle', 'details', '토글', '접기'], icon: ChevronRight, run: (e) => e.chain().focus().setToggle().run() },
    { key: 'toggle-h1', title: '토글 제목 1', description: '크게 — 큰 제목으로 접고 펼치기', keywords: ['toggle', 'heading', 'h1', '토글', '제목', '크게', '큰'], icon: ChevronRight, run: (e) => e.chain().focus().setToggle(1).run() },
    { key: 'toggle-h2', title: '토글 제목 2', description: '중간 — 중간 제목으로 접고 펼치기', keywords: ['toggle', 'heading', 'h2', '토글', '제목', '중간'], icon: ChevronRight, run: (e) => e.chain().focus().setToggle(2).run() },
    { key: 'toggle-h3', title: '토글 제목 3', description: '작게 — 작은 제목으로 접고 펼치기', keywords: ['toggle', 'heading', 'h3', '토글', '제목', '작게', '작은'], icon: ChevronRight, run: (e) => e.chain().focus().setToggle(3).run() },
    { key: 'callout', title: '콜아웃', description: '아이콘이 있는 강조 블록', keywords: ['callout', 'note', '콜아웃', '강조'], icon: Megaphone, run: (e) => e.chain().focus().setCallout().run() },
    { key: 'quote', title: '인용', description: '인용문', keywords: ['quote', 'blockquote', '인용'], icon: Quote, run: (e) => e.chain().focus().toggleBlockquote().run() },
    { key: 'divider', title: '구분선', description: '가로 구분선', keywords: ['divider', 'hr', 'line', '구분'], icon: Minus, run: (e) => e.chain().focus().setHorizontalRule().run() },
    { key: 'code', title: '코드 블록', description: '코드 스니펫', keywords: ['code', 'snippet', '코드'], icon: Code2, run: (e) => e.chain().focus().toggleCodeBlock().run() },
    { key: 'table', title: '표', description: '3×3 표 삽입', keywords: ['table', 'grid', '표', '테이블'], icon: Table, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { key: 'image', title: '이미지', description: '이미지 업로드', keywords: ['image', 'picture', 'photo', '이미지', '사진'], icon: ImageIcon, run: () => onUpload('image') },
    { key: 'file', title: '파일', description: '파일 첨부', keywords: ['file', 'attachment', '파일', '첨부'], icon: File, run: () => onUpload('file') },
  ];
  return assembleSlashItems(base, { onUpload });
}

/** 기본 항목 + 다른 모듈이 등록한 항목(slash-registry.ts) → 묶음 순서로 정렬 */
export function assembleSlashItems(base: SlashItem[], ctx: SlashContext): SlashItem[] {
  const all = [...base, ...SLASH_PROVIDERS.flatMap((p) => p(ctx))].map((i) => ({ ...i, group: i.group ?? DEFAULT_GROUP[i.key] ?? 'basic' }));
  const order = (g: SlashGroup) => SLASH_GROUPS.findIndex((x) => x.key === g);
  return all.map((item, idx) => ({ item, idx })).sort((a, b) => order(a.item.group) - order(b.item.group) || a.idx - b.idx).map((x) => x.item);
}

/** 이미 묶음이 지정된 항목 목록을 묶음 순서로 정렬 (미디어·데이터베이스 항목을 합친 뒤 사용) */
export function sortSlashItems(items: SlashItem[]): SlashItem[] {
  const order = (g: SlashGroup | undefined) => SLASH_GROUPS.findIndex((x) => x.key === (g ?? 'basic'));
  return items.map((item, idx) => ({ item, idx })).sort((a, b) => order(a.item.group) - order(b.item.group) || a.idx - b.idx).map((x) => x.item);
}

/** 검색어로 거르기 (한글 초성·퍼지, 최근 사용 우선) */
export function filterSlashItems(items: SlashItem[], query: string, recent: string[] = readRecent()): SlashItem[] {
  return searchSlashItems(items, query, recent);
}

interface MenuHandle {
  onKeyDown: (e: KeyboardEvent) => boolean;
}

const SlashMenu = forwardRef<MenuHandle, { items: SlashItem[]; query: string; command: (item: SlashItem) => void }>(function SlashMenu({ items, query, command }, ref) {
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const headers = useMemo(() => sectionHeaders(items, query), [items, query]);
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
    <div ref={listRef} role="listbox" aria-label="블록 선택" className="max-h-80 w-72 overflow-y-auto rounded-lg border border-border bg-background p-1 shadow-xl">
      {items.length === 0 ? (
        <p className="px-2 py-3 text-center text-xs text-muted-foreground">일치하는 블록이 없습니다</p>
      ) : (
        items.map((item, i) => (
          <SlashRow key={item.key} header={headers[i]}>
            <button
              type="button"
              role="option"
              aria-selected={i === index}
              data-index={i}
              onMouseEnter={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => command(item)}
              className={cn('flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm', i === index && 'bg-muted')}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background"><item.icon className="size-4" /></span>
              <span className="min-w-0">
                <span className="block font-medium">{item.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{item.description}</span>
              </span>
            </button>
          </SlashRow>
        ))
      )}
    </div>
  );
});

/** 묶음 제목 목록: 검색어가 없으면 최근 사용 → 묶음별, 있으면 '검색 결과' 하나 */
function sectionHeaders(items: SlashItem[], query: string): (string | null)[] {
  if (query.trim()) return items.map((_, i) => (i === 0 ? '검색 결과' : null));
  const recent = new Set(readRecent());
  let n = 0;
  while (n < items.length && recent.has(items[n].key)) n++;
  const labels = items.map((it, idx) => (idx < n ? '최근 사용' : (SLASH_GROUPS.find((g) => g.key === it.group)?.label ?? '기본 블록')));
  return labels.map((l, i) => (i === 0 || labels[i - 1] !== l ? l : null));
}

function SlashRow({ header, children }: { header: string | null; children: React.ReactNode }) {
  return (
    <>
      {header && <p className="px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground first:pt-1" role="presentation">{header}</p>}
      {children}
    </>
  );
}

/** "/" 입력 시 블록 선택 메뉴 (@tiptap/suggestion 기반, 별도 팝업 라이브러리 없이 고정 위치 렌더링) */
export const SlashCommand = Extension.create<{ getItems: () => SlashItem[] }>({
  name: 'slashCommand',
  addOptions() {
    return { getItems: () => [] };
  },
  addProseMirrorPlugins() {
    const getItems = this.options.getItems;
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        char: '/',
        pluginKey: new PluginKey('slashCommand'),
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          // 코드 블록 안에서는 비활성
          return $from.parent.type.name !== 'codeBlock';
        },
        items: ({ query }) => filterSlashItems(getItems(), query),
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: SlashItem }) => {
          pushRecent(props.key);
          editor.chain().focus().deleteRange(range).run();
          props.run(editor);
        },
        render: () => {
          let renderer: ReactRenderer<MenuHandle> | null = null;
          let container: HTMLDivElement | null = null;
          const place = (props: SuggestionProps<SlashItem, SlashItem>) => {
            const rect = props.clientRect?.();
            if (!rect || !container) return;
            const below = window.innerHeight - rect.bottom > 340;
            container.style.left = `${Math.min(rect.left, window.innerWidth - 300)}px`;
            container.style.top = below ? `${rect.bottom + 6}px` : `${Math.max(8, rect.top - 330)}px`;
          };
          return {
            onStart: (props) => {
              container = document.createElement('div');
              container.style.position = 'fixed';
              container.style.zIndex = '70';
              document.body.appendChild(container);
              renderer = new ReactRenderer(SlashMenu, { props: { items: props.items, query: props.query, command: props.command }, editor: props.editor });
              container.appendChild(renderer.element);
              place(props);
            },
            onUpdate: (props) => {
              renderer?.updateProps({ items: props.items, query: props.query, command: props.command });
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
      }),
    ];
  },
});
