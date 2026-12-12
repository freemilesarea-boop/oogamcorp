import {
  AnswerValidationError, aggregate, answerCell, canViewResults, effectiveStatus, isValidYmd, resultsLocked, shuffle, validateAnswers, type RuleQuestion,
} from './survey-rules';

const opt = (id: string, order: number) => ({ id, label: `보기${id}`, order });
const q = (id: string, type: RuleQuestion['type'], extra: Partial<RuleQuestion> = {}): RuleQuestion => ({
  id, order: Number(id.replace(/\D/g, '')) || 0, type, title: `문항${id}`, required: false, scaleMin: null, scaleMax: null, allowOther: false, options: [], ...extra,
});

const single = q('q1', 'SINGLE_CHOICE', { required: true, allowOther: true, options: [opt('a', 0), opt('b', 1)] });
const multi = q('q2', 'MULTI_CHOICE', { options: [opt('c', 0), opt('d', 1), opt('e', 2)] });
const text = q('q3', 'TEXT');
const long = q('q4', 'LONG_TEXT');
const scale = q('q5', 'SCALE', { scaleMin: 0, scaleMax: 10 });
const date = q('q6', 'DATE');
const rank = q('q7', 'RANKING', { options: [opt('x', 0), opt('y', 1), opt('z', 2)] });
const ALL = [single, multi, text, long, scale, date, rank];

function errorsOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (e) {
    if (e instanceof AnswerValidationError) return e.errors.map((x) => x.message);
    throw e;
  }
  return [];
}

describe('validateAnswers', () => {
  it('accepts a valid full response and normalizes it', () => {
    const out = validateAnswers(ALL, [
      { questionId: 'q1', optionIds: ['a'] },
      { questionId: 'q2', optionIds: ['c', 'e'] },
      { questionId: 'q3', text: '  한 줄  ' },
      { questionId: 'q4', text: '여러\n줄' },
      { questionId: 'q5', number: 0 },
      { questionId: 'q6', date: '2026-12-31' },
      { questionId: 'q7', optionIds: ['z', 'x', 'y'] },
    ]);
    expect(out).toHaveLength(7);
    expect(out.find((a) => a.questionId === 'q3')!.text).toBe('한 줄');
  });

  it('enforces required questions and skips empty optional ones', () => {
    expect(errorsOf(() => validateAnswers(ALL, []))).toEqual([expect.stringContaining('필수 문항')]);
    expect(validateAnswers(ALL, [{ questionId: 'q1', otherText: '직접 입력' }, { questionId: 'q3', text: '   ' }])).toHaveLength(1);
  });

  it('validates choice questions (single, other, unknown option, duplicates)', () => {
    expect(errorsOf(() => validateAnswers([single], [{ questionId: 'q1', optionIds: ['a', 'b'] }]))[0]).toContain('하나만');
    expect(errorsOf(() => validateAnswers([single], [{ questionId: 'q1', optionIds: ['a'], otherText: '또' }]))[0]).toContain('하나만');
    expect(errorsOf(() => validateAnswers([single], [{ questionId: 'q1', optionIds: ['nope'] }]))[0]).toContain('없는 보기');
    expect(errorsOf(() => validateAnswers([multi], [{ questionId: 'q2', optionIds: ['c', 'c'] }]))[0]).toContain('두 번');
    expect(errorsOf(() => validateAnswers([multi], [{ questionId: 'q2', otherText: '기타' }]))[0]).toContain('기타');
  });

  it('validates text length and single line', () => {
    expect(errorsOf(() => validateAnswers([text], [{ questionId: 'q3', text: 'a\nb' }]))[0]).toContain('한 줄');
    expect(errorsOf(() => validateAnswers([text], [{ questionId: 'q3', text: 'a'.repeat(501) }]))[0]).toContain('500');
    expect(errorsOf(() => validateAnswers([long], [{ questionId: 'q4', text: 'a'.repeat(5001) }]))[0]).toContain('5000');
  });

  it('validates scale range (default 1–5) and integers', () => {
    const s15 = q('q9', 'SCALE');
    expect(errorsOf(() => validateAnswers([s15], [{ questionId: 'q9', number: 0 }]))[0]).toContain('1–5');
    expect(errorsOf(() => validateAnswers([s15], [{ questionId: 'q9', number: 2.5 }]))).toHaveLength(1);
    expect(errorsOf(() => validateAnswers([scale], [{ questionId: 'q5', number: 11 }]))[0]).toContain('0–10');
    expect(validateAnswers([scale], [{ questionId: 'q5', number: 10 }])[0].number).toBe(10);
  });

  it('validates dates and ranking permutations', () => {
    expect(isValidYmd('2026-02-30')).toBe(false);
    expect(errorsOf(() => validateAnswers([date], [{ questionId: 'q6', date: '2026-02-30' }]))).toHaveLength(1);
    expect(errorsOf(() => validateAnswers([rank], [{ questionId: 'q7', optionIds: ['x', 'y'] }]))[0]).toContain('순위');
    expect(errorsOf(() => validateAnswers([rank], [{ questionId: 'q7', optionIds: ['x', 'x', 'y'] }]))).toHaveLength(1);
  });

  it('rejects unknown and duplicated questions', () => {
    expect(errorsOf(() => validateAnswers([text], [{ questionId: 'zz', text: 'a' }]))[0]).toContain('없는 문항');
    expect(errorsOf(() => validateAnswers([text], [{ questionId: 'q3', text: 'a' }, { questionId: 'q3', text: 'b' }]))[0]).toContain('두 번');
  });
});

describe('results visibility', () => {
  const base = { canManage: false, inAudience: true, responded: false, closed: false };
  it('managers always see results', () => {
    expect(canViewResults({ ...base, canManage: true, inAudience: false, visibility: 'AUTHOR_ONLY' })).toBe(true);
  });
  it('applies each visibility rule for audience members', () => {
    expect(canViewResults({ ...base, visibility: 'AUTHOR_ONLY', responded: true, closed: true })).toBe(false);
    expect(canViewResults({ ...base, visibility: 'AFTER_RESPONSE' })).toBe(false);
    expect(canViewResults({ ...base, visibility: 'AFTER_RESPONSE', responded: true })).toBe(true);
    expect(canViewResults({ ...base, visibility: 'AFTER_CLOSE', responded: true })).toBe(false);
    expect(canViewResults({ ...base, visibility: 'AFTER_CLOSE', closed: true })).toBe(true);
    expect(canViewResults({ ...base, visibility: 'ALWAYS' })).toBe(true);
    expect(canViewResults({ ...base, inAudience: false, visibility: 'ALWAYS' })).toBe(false);
  });
  it('locks anonymous results under 3 responses only', () => {
    expect(resultsLocked('ANONYMOUS', 2)).toBe(true);
    expect(resultsLocked('ANONYMOUS', 3)).toBe(false);
    expect(resultsLocked('NAMED', 1)).toBe(false);
  });
  it('computes effective status', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    expect(effectiveStatus({ status: 'OPEN', opensAt: new Date('2026-12-13T00:00:00Z'), closesAt: null }, now)).toBe('SCHEDULED');
    expect(effectiveStatus({ status: 'OPEN', opensAt: null, closesAt: new Date('2026-12-11T00:00:00Z') }, now)).toBe('CLOSED');
    expect(effectiveStatus({ status: 'OPEN', opensAt: null, closesAt: null }, now)).toBe('OPEN');
    expect(effectiveStatus({ status: 'DRAFT', opensAt: null, closesAt: null }, now)).toBe('DRAFT');
  });
});

describe('aggregate', () => {
  const answers = [
    { questionId: 'q1', optionIds: ['a'], otherText: null, text: null, number: null, date: null },
    { questionId: 'q1', optionIds: [], otherText: '기타1', text: null, number: null, date: null },
    { questionId: 'q1', optionIds: ['a'], otherText: null, text: null, number: null, date: null },
    { questionId: 'q5', optionIds: [], otherText: null, text: null, number: 10, date: null },
    { questionId: 'q5', optionIds: [], otherText: null, text: null, number: 5, date: null },
    { questionId: 'q6', optionIds: [], otherText: null, text: null, number: null, date: '2026-12-20' },
    { questionId: 'q6', optionIds: [], otherText: null, text: null, number: null, date: '2026-12-19' },
    { questionId: 'q7', optionIds: ['y', 'x', 'z'], otherText: null, text: null, number: null, date: null },
    { questionId: 'q7', optionIds: ['y', 'z', 'x'], otherText: null, text: null, number: null, date: null },
    { questionId: 'q3', optionIds: [], otherText: null, text: '좋아요', number: null, date: null },
  ];
  const res = aggregate(ALL, answers);
  it('counts choices and other texts', () => {
    const r = res.find((x) => x.questionId === 'q1')!;
    expect(r.type).toBe('SINGLE_CHOICE');
    if (r.type !== 'SINGLE_CHOICE') return;
    expect(r.options.map((o) => o.count)).toEqual([2, 0]);
    expect(r.otherCount).toBe(1);
    expect(r.otherTexts).toEqual(['기타1']);
  });
  it('scale distribution and average', () => {
    const r = res.find((x) => x.questionId === 'q5')!;
    if (r.type !== 'SCALE') throw new Error();
    expect(r.distribution).toHaveLength(11);
    expect(r.average).toBe(7.5);
  });
  it('dates sorted, ranking by borda score', () => {
    const d = res.find((x) => x.questionId === 'q6')!;
    if (d.type !== 'DATE') throw new Error();
    expect(d.dates.map((x) => x.date)).toEqual(['2026-12-19', '2026-12-20']);
    const r = res.find((x) => x.questionId === 'q7')!;
    if (r.type !== 'RANKING') throw new Error();
    expect(r.options[0]).toMatchObject({ optionId: 'y', averageRank: 1, firstCount: 2, score: 6 });
  });
  it('formats export cells', () => {
    expect(answerCell(single, answers[1])).toBe('기타: 기타1');
    expect(answerCell(rank, answers[7])).toBe('1. 보기y > 2. 보기x > 3. 보기z');
    expect(answerCell(text, undefined)).toBe('');
  });
  it('shuffle keeps elements', () => {
    const arr = Array.from({ length: 50 }, (_, i) => i);
    expect([...shuffle(arr)].sort((a, b) => a - b)).toEqual(arr);
  });
});
