'use client';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clampTextSize, CMS_TEXT_SIZE_MAX, CMS_TEXT_SIZE_MIN } from '@oogam/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * 글씨 크기 조절 — 미리보기에서 글씨를 골라 모서리 손잡이를 끌거나 −/+ 로 키우고 줄인다.
 * 값은 content.textSizes { 위치 키: 배율 } 로 저장되고 공개 사이트는 원래 크기 × 배율로 표시한다.
 */
export type TextSizeMap = Record<string, number>;

const TOP: Record<string, string> = {
  label: '상단 라벨', title: '페이지 제목', lead: '설명글(리드)', body: '본문',
};
const PREFIX: Record<string, string> = {
  hero: 'Hero', intro: '회사 소개', businessSection: '사업 영역 섹션', brandsSection: '브랜드 섹션',
  featuredSection: '주요 프로젝트 섹션', newsSection: '뉴스 섹션', cta: '파트너십 CTA',
  bodySection: '본문 왼쪽', areasSection: '카드 목록', ctaSection: '하단 문의 띠', valuesSection: '핵심 가치', listSection: '모집 공고',
};
const PART: Record<string, string> = {
  label: '라벨', heading: '제목', description: '설명글', body: '본문', title: '헤드라인', lines: '서브 라인', eyebrow: '워드마크',
  cardTitle: '카드 제목', cardBody: '카드 설명',
};

/** 위치 키 → 화면 이름 (예: brandsSection.heading → 브랜드 섹션 · 제목) */
export function slotLabel(k: string): string {
  if (TOP[k]) return TOP[k];
  const [a, b] = k.split('.');
  if (!b) return k;
  return `${PREFIX[a] ?? a} · ${PART[b] ?? b}`;
}

export const pct = (v: number) => `${Math.round(v * 100)}%`;
const STEP = 0.05;
/** 손잡이를 끈 거리(px) → 배율 변화. 250px 끌면 +100% */
const DRAG_PX_PER_UNIT = 250;

/** 끈 거리로 새 배율 계산 (오른쪽·아래 = 크게, 왼쪽·위 = 작게) */
export function dragScale(start: number, dx: number, dy: number): number {
  return clampTextSize(start + (dx + dy) / DRAG_PX_PER_UNIT);
}

/** 배율 한 단계 (−/+ 버튼) */
export function stepScale(v: number, dir: -1 | 1): number {
  return clampTextSize(v + dir * STEP);
}

/** 한 곳의 배율을 바꾼 새 textSizes (1 이면 지움, 모두 지우면 undefined) */
export function withSize(sizes: TextSizeMap | undefined, slot: string, v: number): TextSizeMap | undefined {
  const next = { ...(sizes ?? {}) };
  const c = clampTextSize(v);
  if (c === 1) delete next[slot];
  else next[slot] = c;
  return Object.keys(next).length ? next : undefined;
}

interface Box { top: number; left: number; width: number; height: number }

function findSlot(root: HTMLElement, slot: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-text-slot="${CSS.escape(slot)}"]`);
}

/** 미리보기 위에 겹쳐 그리는 조절 상자. container 는 position:relative 인 스크롤 영역 */
export function TextSizeOverlay({
  container, sizes, onChange, measureKey,
}: {
  container: HTMLElement | null;
  sizes: TextSizeMap | undefined;
  onChange: (slot: string, v: number) => void;
  /** 미리보기 내용이 바뀔 때마다 위치를 다시 잰다 */
  measureKey: unknown;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<{ hover?: Box; selected?: Box }>({});
  const drag = useRef<{ x: number; y: number; start: number } | null>(null);

  const measure = useCallback((slot: string | null): Box | undefined => {
    if (!container || !slot) return undefined;
    const el = findSlot(container, slot);
    if (!el) return undefined;
    const c = container.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { top: r.top - c.top + container.scrollTop, left: r.left - c.left + container.scrollLeft, width: r.width, height: r.height };
  }, [container]);

  useLayoutEffect(() => {
    setBoxes({ hover: hover && hover !== selected ? measure(hover) : undefined, selected: measure(selected) });
  }, [hover, selected, measure, measureKey, sizes]);

  useEffect(() => {
    if (!container) return;
    const slotOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-text-slot]')?.dataset.textSlot ?? null : null);
    const move = (e: PointerEvent) => { if (!drag.current) setHover(slotOf(e.target)); };
    const leave = () => { if (!drag.current) setHover(null); };
    // 미리보기 안 링크·버튼은 누르지 않고 글씨를 고른다
    const click = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest('[data-text-size-ui]')) return;
      e.preventDefault();
      e.stopPropagation();
      setSelected(slotOf(e.target));
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected(null); };
    container.addEventListener('pointermove', move);
    container.addEventListener('pointerleave', leave);
    container.addEventListener('click', click, true);
    window.addEventListener('keydown', key);
    return () => {
      container.removeEventListener('pointermove', move);
      container.removeEventListener('pointerleave', leave);
      container.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key);
    };
  }, [container]);

  const cur = selected ? sizes?.[selected] ?? 1 : 1;
  const sb = boxes.selected;

  return (
    <>
      {boxes.hover && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 rounded-sm outline-dashed outline-2 outline-sky-500/70"
          style={{ top: boxes.hover.top - 2, left: boxes.hover.left - 2, width: boxes.hover.width + 4, height: boxes.hover.height + 4 }}
        />
      )}
      {selected && sb && (
        <>
          <div
            className="pointer-events-none absolute z-10 rounded-sm outline outline-2 outline-sky-500"
            style={{ top: sb.top - 2, left: sb.left - 2, width: sb.width + 4, height: sb.height + 4 }}
          />
          <div
            data-text-size-ui
            role="toolbar"
            aria-label={`${slotLabel(selected)} 글씨 크기`}
            className="absolute z-20 flex items-center gap-1 rounded-md border border-border bg-background px-1.5 py-1 text-xs text-foreground shadow-md"
            style={{ top: Math.max(0, sb.top - 38), left: sb.left }}
          >
            <span className="px-1 font-medium">{slotLabel(selected)}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="글씨 작게" disabled={cur <= CMS_TEXT_SIZE_MIN} onClick={() => onChange(selected, stepScale(cur, -1))}><Minus /></Button>
            <span className="w-11 text-center tabular-nums" data-testid="text-size-value">{pct(cur)}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="글씨 크게" disabled={cur >= CMS_TEXT_SIZE_MAX} onClick={() => onChange(selected, stepScale(cur, 1))}><Plus /></Button>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="기본 크기로" disabled={cur === 1} onClick={() => onChange(selected, 1)}><RotateCcw /></Button>
          </div>
          <div
            data-text-size-ui
            role="slider"
            tabIndex={0}
            aria-label={`${slotLabel(selected)} 글씨 크기 손잡이 (끌어서 조절)`}
            aria-valuemin={CMS_TEXT_SIZE_MIN * 100}
            aria-valuemax={CMS_TEXT_SIZE_MAX * 100}
            aria-valuenow={Math.round(cur * 100)}
            className="absolute z-20 size-4 cursor-nwse-resize touch-none rounded-sm border-2 border-white bg-sky-500 shadow"
            style={{ top: sb.top + sb.height - 6, left: sb.left + sb.width - 6 }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, start: cur };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              const v = dragScale(d.start, e.clientX - d.x, e.clientY - d.y);
              if (v !== (sizes?.[selected] ?? 1)) onChange(selected, v);
            }}
            onPointerUp={(e) => { drag.current = null; e.currentTarget.releasePointerCapture(e.pointerId); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); onChange(selected, stepScale(cur, 1)); }
              if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); onChange(selected, stepScale(cur, -1)); }
            }}
          />
        </>
      )}
    </>
  );
}

/** 편집 폼 쪽 목록 — 바꾼 글씨 크기를 숫자로 확인·수정·되돌리기 */
export function TextSizeList({ sizes, onChange, onReset, disabled }: { sizes: TextSizeMap | undefined; onChange: (slot: string, v: number) => void; onReset: () => void; disabled?: boolean }) {
  const entries = Object.entries(sizes ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-4">
      <legend className="px-1 text-sm font-semibold">글씨 크기</legend>
      <p className="text-xs text-muted-foreground">
        오른쪽 미리보기 위 <b>글씨 크기 조절</b>을 켜고 글씨를 누른 뒤, 파란 모서리 손잡이를 끌거나 −/+ 를 누르세요.
        오른쪽·아래로 끌면 커지고 왼쪽·위로 끌면 작아집니다. 휴대폰 화면에서도 같은 비율로 바뀝니다.
      </p>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">모든 글씨가 기본 크기입니다.</p>
      ) : (
        <ul className="space-y-2">
          {entries.map(([k, v]) => (
            <li key={k} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{slotLabel(k)}</span>
              <input
                type="range"
                aria-label={`${slotLabel(k)} 글씨 크기`}
                min={CMS_TEXT_SIZE_MIN * 100}
                max={CMS_TEXT_SIZE_MAX * 100}
                step={5}
                value={Math.round(v * 100)}
                disabled={disabled}
                onChange={(e) => onChange(k, Number(e.target.value) / 100)}
                className={cn('w-32 accent-foreground')}
              />
              <span className="w-11 text-right tabular-nums">{pct(v)}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`${slotLabel(k)} 기본 크기로`} disabled={disabled} onClick={() => onChange(k, 1)}><RotateCcw /></Button>
            </li>
          ))}
        </ul>
      )}
      {entries.length > 0 && <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onReset}>모두 기본 크기로</Button>}
    </fieldset>
  );
}
