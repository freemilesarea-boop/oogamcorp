import { compile, evaluate, FormulaError, resultTypeOf, toCellValue, type FType, type FValue } from './formula';

const props: Record<string, { id: string; type: FType; v: FValue }> = {
  단가: { id: 'p1', type: 'number', v: 1200 },
  수량: { id: 'p2', type: 'number', v: 3 },
  완료: { id: 'p3', type: 'boolean', v: false },
  마감일: { id: 'p4', type: 'date', v: new Date('2026-12-20T00:00:00+09:00') },
  이름: { id: 'p5', type: 'text', v: '오감' },
  빈값: { id: 'p6', type: 'number', v: null },
};
const now = new Date('2026-12-11T12:00:00+09:00');
const run = (src: string) => {
  const c = compile(src, (n) => props[n] && { id: props[n].id, type: props[n].type });
  return { type: c.type, deps: c.deps, value: evaluate(c, (n) => props[n].v, now) };
};

describe('formula engine', () => {
  it('does arithmetic with precedence and text concatenation', () => {
    expect(run('prop("단가") * prop("수량") + 100')).toMatchObject({ type: 'number', value: 3700, deps: ['p1', 'p2'] });
    expect(run('-2 * (3 + 4) % 5')).toMatchObject({ value: -4 });
    expect(run('prop("이름") + " " + prop("수량") + "개"').value).toBe('오감 3개');
    expect(run('10 / 0').value).toBeNull();
    expect(run('prop("빈값") + 1').value).toBeNull();
  });

  it('handles logic, comparisons and if/ifs', () => {
    expect(run('if(prop("완료"), "완료", "진행 중")')).toMatchObject({ type: 'text', value: '진행 중' });
    expect(run('prop("단가") > 1000 and not prop("완료")')).toMatchObject({ type: 'boolean', value: true });
    expect(run('prop("수량") >= 5 || prop("이름") == "오감"').value).toBe(true);
    expect(run('ifs(prop("수량") > 5, "많음", prop("수량") > 1, "보통", "적음")').value).toBe('보통');
    expect(run('empty(prop("빈값"))').value).toBe(true);
  });

  it('works with dates in Korean time', () => {
    expect(run('dateBetween(prop("마감일"), now(), "days")')).toMatchObject({ type: 'number', value: 8 });
    expect(run('formatDate(dateAdd(prop("마감일"), 1, "개월"))').value).toBe('2027-01-20');
    expect(run('formatDate(today(), "YYYY.MM.DD")').value).toBe('2026.12.11');
    expect(run('month(prop("마감일"))').value).toBe(12);
    expect(toCellValue(run('dateAdd(prop("마감일"), 2, "days")').value, 'DATE')).toEqual({ start: '2026-12-21T15:00:00.000Z' });
  });

  it('text and math helpers', () => {
    expect(run('round(10 / 3, 2)').value).toBe(3.33);
    expect(run('concat("a", 1, true)').value).toBe('a1true');
    expect(run('length("가나다")').value).toBe(3);
    expect(run('contains(prop("이름"), "감")').value).toBe(true);
    expect(run('max(1, prop("수량"), 2)').value).toBe(3);
    expect(resultTypeOf(run('if(true, 1, "x")').type)).toBe('TEXT');
  });

  it('rejects unsafe or broken input', () => {
    const bad = ['constructor("x")', 'prop("없음")', 'prop(1)', '1 +', '"abc', 'a.b', 'eval("1")', '1;2', `${'('.repeat(300)}1${')'.repeat(300)}`, 'x'.repeat(2001)];
    for (const src of bad) expect(() => run(src)).toThrow(FormulaError);
  });
});

describe('formula engine edge cases', () => {
  it('ignores prototype names for units and returns null for invalid dates', () => {
    expect(run('dateAdd(prop("마감일"), 1, "constructor")').value).toBeNull();
    expect(toCellValue(run('dateAdd(prop("마감일"), 1e300, "days")').value, 'DATE')).toBeNull();
  });
});
