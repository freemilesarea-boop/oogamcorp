'use client';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowRight, Clock, CornerDownLeft, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Spinner } from '@/components/ui/misc';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Highlight, SEARCH_TYPE_ICONS } from './search-ui';
import {
  addRecent, clearRecents, isDirectHref, loadRecents, MIN_QUERY, moveIndex, removeRecent, SEARCH_TYPE_KEYS, SEARCH_TYPE_LABELS,
  type SearchHit, type SearchResponse, type SearchType,
} from './search-utils';

type Option =
  | { kind: 'hit'; hit: SearchHit }
  | { kind: 'recent'; q: string }
  | { kind: 'all'; q: string };

/** 입력이 멈춘 뒤에만 검색 (타자 중 요청 폭주 방지) */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function searchPageHref(q: string, types: SearchType[] = []) {
  const sp = new URLSearchParams({ q });
  if (types.length === 1) sp.set('type', types[0]);
  return `/admin/search?${sp}`;
}

/**
 * 전역 검색 팔레트 (⌘K / Ctrl+K).
 * - ↑/↓ 이동, Enter 열기, Esc 닫기. 검색어가 없으면 최근 검색어를 보여준다.
 * - 유형 칩으로 범위를 좁히고, 마지막 항목 "전체 결과 보기" 는 /admin/search 로 이동한다.
 * - 모바일에서는 화면 전체를 쓴다.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');
  const [types, setTypes] = useState<SearchType[]>([]);
  const [active, setActive] = useState(-1);
  const [recents, setRecents] = useState<string[]>([]);
  const q = input.trim().replace(/\s+/g, ' ');
  const debounced = useDebounced(q, 180);
  const enabled = open && debounced.length >= MIN_QUERY;

  useEffect(() => {
    // 열 때마다 빈 입력 + 최근 검색어로 시작
    if (open) {
      setInput('');
      setRecents(loadRecents());
      setActive(-1);
    }
  }, [open]);

  const result = useQuery({
    queryKey: ['search', 'palette', debounced, types.join(',')],
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    queryFn: () => apiGet<SearchResponse>('/search', { q: debounced, types: types.length ? types.join(',') : undefined, limit: types.length === 1 ? 10 : 4 }),
  });
  const data = enabled ? result.data : undefined;

  const options = useMemo<Option[]>(() => {
    if (q.length < MIN_QUERY) return recents.map((r) => ({ kind: 'recent', q: r }));
    const hits: Option[] = (data?.groups ?? []).flatMap((g) => g.items.map((hit) => ({ kind: 'hit' as const, hit })));
    return [...hits, { kind: 'all', q }];
  }, [q, recents, data]);

  // 결과가 바뀌면 첫 항목 선택
  useEffect(() => setActive(options.length ? 0 : -1), [options]);
  useEffect(() => {
    if (active < 0) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const close = () => onOpenChange(false);
  const go = (href: string) => {
    close();
    if (isDirectHref(href)) window.location.assign(href);
    else router.push(href);
  };
  const choose = (o: Option | undefined) => {
    if (!o) return;
    if (o.kind === 'recent') {
      setInput(o.q);
      inputRef.current?.focus();
      return;
    }
    setRecents(addRecent(q));
    if (o.kind === 'all') go(searchPageHref(o.q, types));
    else go(o.hit.href);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // 한글 조합 중 Enter/화살표 무시
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => moveIndex(i, e.key === 'ArrowDown' ? 1 : -1, options.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = options[active];
      if (o) choose(o);
      else if (q.length >= MIN_QUERY) choose({ kind: 'all', q });
    }
  };
  const toggleType = (t: SearchType) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  // 그룹 제목을 끼워 넣기 위해 이전 항목 유형 추적
  let lastType: SearchType | null = null;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          className="fixed inset-0 z-[60] flex flex-col bg-background shadow-2xl sm:inset-auto sm:left-1/2 sm:top-[12vh] sm:max-h-[72vh] sm:w-[min(640px,calc(100%-2rem))] sm:-translate-x-1/2 sm:rounded-xl sm:border sm:border-border"
        >
          <DialogPrimitive.Title className="sr-only">통합 검색</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b border-border px-3 pt-[env(safe-area-inset-top)]">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="문서·업무·거래처·직원 등 검색"
              aria-label="통합 검색어"
              role="combobox"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              maxLength={100}
              className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
            />
            {result.isFetching && enabled && <Spinner className="size-4" />}
            {input && (
              <button type="button" onClick={() => { setInput(''); inputRef.current?.focus(); }} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="검색어 지우기">
                <X className="size-4" />
              </button>
            )}
            <DialogPrimitive.Close className="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted sm:border sm:border-border" aria-label="검색 닫기">
              <span className="hidden sm:inline">Esc</span><span className="sm:hidden">닫기</span>
            </DialogPrimitive.Close>
          </div>

          <div className="flex gap-1.5 overflow-x-auto border-b border-border px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="검색 유형">
            {SEARCH_TYPE_KEYS.map((t) => {
              const Icon = SEARCH_TYPE_ICONS[t];
              const on = types.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => { toggleType(t); inputRef.current?.focus(); }}
                  className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors', on ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:text-foreground')}
                >
                  <Icon className="size-3.5" />{SEARCH_TYPE_LABELS[t]}
                </button>
              );
            })}
          </div>

          <div ref={listRef} id={listId} role="listbox" aria-label="검색 결과" className="min-h-0 flex-1 overflow-y-auto p-2">
            {q.length < MIN_QUERY ? (
              recents.length ? (
                <div className="mb-1 flex items-center justify-between px-2 pt-1 text-xs font-medium text-muted-foreground">
                  <span>최근 검색</span>
                  <button type="button" className="hover:text-foreground" onClick={() => setRecents(clearRecents())}>모두 지우기</button>
                </div>
              ) : (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">검색어를 {MIN_QUERY}자 이상 입력하세요. 접근 권한이 있는 항목만 표시됩니다.</p>
              )
            ) : enabled && result.isLoading ? (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">검색 중…</p>
            ) : enabled && result.error ? (
              <p className="px-3 py-8 text-center text-sm text-destructive">검색하지 못했습니다: {(result.error as Error).message}</p>
            ) : data && data.total === 0 ? (
              <p className="px-3 pb-2 pt-6 text-center text-sm text-muted-foreground">&quot;{q}&quot;에 대한 결과가 없습니다.</p>
            ) : null}

            {options.map((o, i) => {
              const selected = i === active;
              const common = {
                id: `${listId}-${i}`,
                role: 'option' as const,
                'aria-selected': selected,
                'data-index': i,
                onMouseMove: () => active !== i && setActive(i),
                onClick: () => choose(o),
                className: cn('flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left', selected && 'bg-muted'),
              };
              if (o.kind === 'recent') {
                return (
                  <div key={`r-${o.q}`} {...common}>
                    <Clock className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm">{o.q}</span>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => { e.stopPropagation(); setRecents(removeRecent(o.q)); }}
                      className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                      aria-label={`최근 검색어 ${o.q} 삭제`}
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                );
              }
              if (o.kind === 'all') {
                return (
                  <div key="all" {...common} className={cn(common.className, 'mt-1 border-t border-border pt-2.5 text-sm text-muted-foreground')}>
                    <ArrowRight className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">&quot;{o.q}&quot; 전체 결과 보기</span>
                    {selected && <CornerDownLeft className="size-3.5" />}
                  </div>
                );
              }
              const h = o.hit;
              const Icon = SEARCH_TYPE_ICONS[h.type];
              const header = h.type !== lastType ? SEARCH_TYPE_LABELS[h.type] : null;
              lastType = h.type;
              return (
                <div key={`${h.type}-${h.id}`} role="presentation">
                  {header && <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground" aria-hidden>{header}</div>}
                  <div {...common} aria-label={`${SEARCH_TYPE_LABELS[h.type]}: ${h.title}`}>
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium"><Highlight text={h.title} q={q} /></span>
                        {h.meta && <span className="shrink-0 text-xs text-muted-foreground">{h.meta}</span>}
                      </span>
                      {h.snippet && <span className="block truncate text-xs text-muted-foreground"><Highlight text={h.snippet} q={q} /></span>}
                    </span>
                    {selected && <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" />}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="hidden items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground sm:flex">
            <span><kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> 이동</span>
            <span><kbd className="font-sans">Enter</kbd> 열기</span>
            <span><kbd className="font-sans">Esc</kbd> 닫기</span>
            <span className="ml-auto">권한이 있는 항목만 표시됩니다</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
