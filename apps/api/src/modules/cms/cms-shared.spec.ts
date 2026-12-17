import { normalizeStats, validatePostMetadata } from './cms.shared';

describe('normalizeStats (포트폴리오 성과 숫자)', () => {
  it('값·설명을 다듬고 빈 값은 뺀다', () => {
    expect(normalizeStats([{ value: ' 1,000명+ ', label: ' 누적 수강생 ' }, { value: '', label: 'x' }])).toEqual([{ value: '1,000명+', label: '누적 수강생' }]);
  });
  it('5개 이상·모르는 필드·긴 값은 거부', () => {
    expect(() => normalizeStats(Array.from({ length: 5 }, () => ({ value: '1' })))).toThrow();
    expect(() => normalizeStats([{ value: '1', url: 'x' }])).toThrow();
    expect(() => normalizeStats([{ value: 'x'.repeat(21) }])).toThrow();
  });
  it('미지정이면 그대로 둔다', () => expect(normalizeStats(undefined)).toBeUndefined());
});

describe('validatePostMetadata (뉴스 기사 출처)', () => {
  it('뉴스는 출처·원문 주소만 허용', () => {
    expect(validatePostMetadata('NEWS', { source: '중앙일보', sourceUrl: 'https://example.com/a' })).toEqual({ source: '중앙일보', sourceUrl: 'https://example.com/a' });
    expect(validatePostMetadata('NEWS', {})).toEqual({});
    expect(() => validatePostMetadata('NEWS', { location: '서울' })).toThrow();
    expect(() => validatePostMetadata('INSIGHT', { sourceUrl: 'javascript:alert(1)' })).toThrow();
  });
});
