import { describe, expect, it } from 'vitest';
import { parseStats } from './portfolio-manager';

describe('parseStats', () => {
  it('"숫자 | 설명" 줄을 나눈다 (최대 4개)', () => {
    expect(parseStats('1,000명+ | 누적 수강생\n\n8기|운영 기수\n24시간')).toEqual([
      { value: '1,000명+', label: '누적 수강생' }, { value: '8기', label: '운영 기수' }, { value: '24시간', label: '' },
    ]);
    expect(parseStats('a\nb\nc\nd\ne')).toHaveLength(4);
  });
});
