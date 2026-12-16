import type { CSSProperties, ReactNode } from 'react';

/**
 * 글씨 크기 (CMS content.textSizes) — { 위치 키: 배율 }.
 * 글씨는 원래 크기(반응형 clamp 포함)에 배율을 곱해 표시한다.
 * 관리자 미리보기는 data-text-slot 으로 위치를 찾아 끌어서 조절한다.
 */
export type TextSizes = Record<string, number> | undefined;

export function textScale(sizes: TextSizes, slot: string): number | undefined {
  const v = sizes?.[slot];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v !== 1 ? v : undefined;
}

/** 글씨 한 곳 — 부모 글씨 크기의 배율(em)로 표시. 줄 간격은 부모의 비율을 따른다 */
export function T({ s, k, children }: { s: TextSizes; k: string; children: ReactNode }) {
  const v = textScale(s, k);
  return (
    <span data-text-slot={k} style={v ? { fontSize: `${v}em` } : undefined}>
      {children}
    </span>
  );
}

/** 본문(마크다운)처럼 안쪽 요소가 많은 곳 — CSS 변수 --ts 로 배율 전달 */
export function scaleVar(sizes: TextSizes, slot: string): CSSProperties | undefined {
  const v = textScale(sizes, slot);
  return v ? ({ '--ts': v } as CSSProperties) : undefined;
}
