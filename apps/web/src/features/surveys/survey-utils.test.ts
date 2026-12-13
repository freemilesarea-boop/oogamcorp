import { describe, expect, it } from 'vitest';
import {
  changeType, choiceChartData, emptyAnswer, emptyQuestion, formatRate, freeTextWarning, isAnswered, missingRequired, moveItem, pct, rankingRows, scaleChartData,
  toPayloadQuestion, toSubmitPayload, topChoices, validateDraft,
} from './survey-utils';
import type { SurveyQuestion } from './types';

const q = (id: string, type: SurveyQuestion['type'], extra: Partial<SurveyQuestion> = {}): SurveyQuestion => ({
  id, order: 0, type, title: id, description: null, required: false, scaleMin: null, scaleMax: null, scaleMinLabel: null, scaleMaxLabel: null, allowOther: false,
  options: [{ id: `${id}a`, order: 0, label: 'A' }, { id: `${id}b`, order: 1, label: 'B' }], ...extra,
});

describe('result aggregation helpers', () => {
  it('computes choice chart rows with percentages and other', () => {
    const rows = choiceChartData({ questionId: 'x', type: 'SINGLE_CHOICE', answered: 4, options: [{ optionId: 'a', label: 'A', count: 3 }, { optionId: 'b', label: 'B', count: 0 }], otherCount: 1, otherTexts: ['z'] });
    expect(rows).toEqual([{ label: 'A', count: 3, percent: 75 }, { label: 'B', count: 0, percent: 0 }, { label: '기타', count: 1, percent: 25 }]);
  });
  it('scale rows and ranking order', () => {
    expect(scaleChartData({ questionId: 'x', type: 'SCALE', answered: 3, min: 1, max: 2, distribution: [{ value: 1, count: 1 }, { value: 2, count: 2 }], average: 1.67 }).map((r) => r.percent)).toEqual([33.3, 66.7]);
    const ranked = rankingRows({ questionId: 'x', type: 'RANKING', answered: 2, options: [
      { optionId: 'a', label: 'A', averageRank: 2, firstCount: 0, score: 2 },
      { optionId: 'b', label: 'B', averageRank: 1, firstCount: 2, score: 4 },
    ] });
    expect(ranked.map((r) => [r.label, r.place])).toEqual([['B', 1], ['A', 2]]);
  });
  it('top choices, pct and rate formatting', () => {
    expect(topChoices({ questionId: 'x', type: 'MULTI_CHOICE', answered: 2, options: [{ optionId: 'a', label: 'A', count: 2 }, { optionId: 'b', label: 'B', count: 2 }], otherCount: 0, otherTexts: [] })).toEqual(['A', 'B']);
    expect(pct(1, 0)).toBe(0);
    expect(formatRate(25)).toBe('25%');
    expect(formatRate(33.3)).toBe('33.3%');
    expect(formatRate(null)).toBe('-');
  });
});

describe('builder helpers', () => {
  it('validates drafts', () => {
    const d = { title: '', questions: [{ ...emptyQuestion('SINGLE_CHOICE'), title: 'Q', options: ['a', 'a'] }], anonymity: 'ANONYMOUS' as const, allowEdit: true, opensAt: '', closesAt: '' };
    const errs = validateDraft(d, true);
    expect(errs).toEqual(expect.arrayContaining(['설문 제목을 입력하세요.', '1번 문항: 같은 보기가 있습니다.', '익명 설문은 응답 수정을 허용할 수 없습니다.']));
    expect(validateDraft({ ...d, title: 't', questions: [], allowEdit: false }, true)).toEqual(['문항을 하나 이상 추가하세요.']);
  });
  it('moves items and changes types', () => {
    expect(moveItem([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    const t = changeType({ ...emptyQuestion('SINGLE_CHOICE'), allowOther: true }, 'TEXT');
    expect(t.options).toEqual([]);
    expect(t.allowOther).toBe(false);
    expect(changeType(emptyQuestion('TEXT'), 'RANKING').options).toHaveLength(2);
  });
  it('builds payloads', () => {
    const p = toPayloadQuestion({ ...emptyQuestion('SCALE'), title: ' 만족도 ', scale: '0-10' });
    expect(p).toMatchObject({ title: '만족도', scaleMin: 0, scaleMax: 10, options: [] });
  });
  it('warns about free text in anonymous surveys', () => {
    expect(freeTextWarning('ANONYMOUS', [{ type: 'LONG_TEXT' }])).toContain('응답자를 짐작');
    expect(freeTextWarning('NAMED', [{ type: 'LONG_TEXT' }])).toBeNull();
    expect(freeTextWarning('ANONYMOUS', [{ type: 'SCALE' }])).toBeNull();
  });
});

describe('response helpers', () => {
  it('detects missing required and builds submit payload', () => {
    const qs = [q('s', 'SINGLE_CHOICE', { required: true }), q('r', 'RANKING'), q('t', 'TEXT')];
    const answers = Object.fromEntries(qs.map((x) => [x.id, emptyAnswer(x)]));
    expect(missingRequired(qs, answers)).toEqual(['s']);
    expect(isAnswered(qs[1], answers.r)).toBe(true);
    answers.s = { ...answers.s, otherText: ' 직접 ' };
    const body = toSubmitPayload(qs, answers);
    expect(body.answers.map((a) => a.questionId)).toEqual(['s', 'r']);
    expect(body.answers[0]).toMatchObject({ optionIds: [], otherText: '직접' });
  });
});
