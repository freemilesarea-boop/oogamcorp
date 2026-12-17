import { describe, expect, it } from 'vitest';
import { areaPoints } from './home-pro';

describe('home-pro — 사업 영역 카드 요점', () => {
  it('본문의 목록 줄만 최대 3개 뽑는다', () => {
    expect(areaPoints('소개 문장\n- AI 음원 수익화 강의 운영\n* **실습** 중심 교육\n• 기업 교육\n- 네 번째')).toEqual(['AI 음원 수익화 강의 운영', '실습 중심 교육', '기업 교육']);
    expect(areaPoints(null)).toEqual([]);
    expect(areaPoints('목록 없음')).toEqual([]);
  });
});
