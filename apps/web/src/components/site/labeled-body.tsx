import { Markdown } from './markdown';
import { scaleVar, T } from './text-size';
import type { GenericContent } from './types';
import { bodyCols, SectionLabel } from './ui';

/**
 * 하위 페이지 본문 — 왼쪽에 섹션 라벨(예: "01 — Business Areas"), 오른쪽에 본문.
 * 라벨·번호는 CMS 'bodySection'(본문 왼쪽 라벨)에서 바꾸거나 숨긴다.
 * 라벨이 없으면(defaultLabel 도 없고 CMS 도 비움) 본문만 원래 위치에 표시.
 */
export function LabeledBody({
  content, defaultLabel, index, className, noLabelCols,
}: {
  content: GenericContent | undefined;
  /** CMS 에서 라벨을 비웠을 때 쓸 기본 라벨 (없으면 라벨 없음) */
  defaultLabel?: string;
  index?: string;
  /** section 여백 */
  className?: string;
  /** 라벨이 없을 때 본문 칸 (페이지 원래 위치) */
  noLabelCols: string;
}) {
  if (!content?.body) return null;
  const sec = content.bodySection;
  const label = sec?.hidden ? '' : sec?.label || defaultLabel || '';
  const custom = content.bodyLayout && content.bodyLayout !== 'default';
  return (
    <section className={className ?? 'py-20 md:py-28'}>
      <div className="container-site grid grid-cols-12 gap-x-6">
        {label && (
          <div className={custom ? 'col-span-12 mb-10' : 'col-span-12 mb-10 md:col-span-3 md:mb-0'}>
            <SectionLabel index={sec?.hideIndex ? undefined : index}><T s={content.textSizes} k="bodySection.label">{label}</T></SectionLabel>
          </div>
        )}
        <Markdown
          source={content.body}
          size="lg"
          align={content.bodyAlign}
          slot="body"
          style={scaleVar(content.textSizes, 'body')}
          className={bodyCols(content.bodyLayout, label ? 'col-span-12 max-w-3xl md:col-span-8' : noLabelCols)}
        />
      </div>
    </section>
  );
}

/** 섹션 번호 매기기 — 번호를 숨긴 섹션은 건너뛴다 */
export function counter() {
  let n = 0;
  return (hide?: boolean) => (hide ? undefined : String(++n).padStart(2, '0'));
}
