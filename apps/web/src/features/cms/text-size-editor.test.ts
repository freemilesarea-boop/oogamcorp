import { describe, expect, it } from 'vitest';
import { dragScale, pct, slotLabel, stepScale, withSize } from './text-size-editor';
import { textScale } from '@/components/site/text-size';

describe('글씨 크기 조절', () => {
  it('끈 거리로 배율을 계산한다 (오른쪽·아래 = 크게, 범위·5% 단위)', () => {
    expect(dragScale(1, 125, 125)).toBe(2);
    expect(dragScale(1, -50, 0)).toBe(0.8);
    expect(dragScale(1, 3, 2)).toBe(1);
    expect(dragScale(2.8, 500, 500)).toBe(3);
    expect(dragScale(0.5, -500, -500)).toBe(0.4);
  });

  it('−/+ 는 5%씩 바꾼다', () => {
    expect(stepScale(1, 1)).toBe(1.05);
    expect(stepScale(1, -1)).toBe(0.95);
    expect(stepScale(0.4, -1)).toBe(0.4);
  });

  it('기본 크기(100%)는 저장하지 않는다', () => {
    expect(withSize(undefined, 'title', 1.2)).toEqual({ title: 1.2 });
    expect(withSize({ title: 1.2, lead: 0.9 }, 'title', 1)).toEqual({ lead: 0.9 });
    expect(withSize({ title: 1.2 }, 'title', 1)).toBeUndefined();
  });

  it('위치 이름을 화면 이름으로 바꾼다', () => {
    expect(slotLabel('title')).toBe('페이지 제목');
    expect(slotLabel('brandsSection.heading')).toBe('브랜드 섹션 · 제목');
    expect(slotLabel('hero.title')).toBe('Hero · 헤드라인');
    expect(slotLabel('areasSection.cardTitle')).toBe('카드 목록 · 카드 제목');
    expect(pct(1.25)).toBe('125%');
  });

  it('공개 사이트는 1 이 아닌 유효한 배율만 적용한다', () => {
    expect(textScale({ title: 1.5 }, 'title')).toBe(1.5);
    expect(textScale({ title: 1 }, 'title')).toBeUndefined();
    expect(textScale({ title: Number.NaN }, 'title')).toBeUndefined();
    expect(textScale(undefined, 'title')).toBeUndefined();
  });
});
