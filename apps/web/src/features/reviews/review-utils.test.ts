import { describe, expect, it } from 'vitest';
import { answerProgress, cleanAnswers, dueLabel, enabledStages, newQuestion, ratingText, sectionsFor, shares, stageSteps, templateProblems } from './review-utils';
import type { TemplateSnapshot } from './types';

const t: TemplateSnapshot = {
  name: '양식',
  ratingLabels: ['1', '2', '3', '4', '5'],
  sections: [
    { id: 's1', title: '성과', questions: [{ id: 'okr', type: 'OKR', title: 'OKR' }, { id: 'r', type: 'RATING', title: '달성도', required: true }] },
    { id: 's2', title: '매니저 전용', questions: [{ id: 'm', type: 'TEXT', title: '총평', kinds: ['MANAGER'] }] },
    { id: 's3', title: '역량', questions: [{ id: 'c', type: 'COMPETENCY', title: '역량', required: true, competencies: ['협업', '책임감'] }] },
  ],
};

describe('review utils', () => {
  it('stages skip disabled steps and mark progress', () => {
    expect(enabledStages({ peerEnabled: false, calibrationEnabled: true })).toEqual(['DRAFT', 'SELF', 'MANAGER', 'CALIBRATION', 'RELEASED', 'CLOSED']);
    const steps = stageSteps({ status: 'MANAGER', peerEnabled: true, calibrationEnabled: false });
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current', 'todo', 'todo']);
  });

  it('filters sections per review kind', () => {
    expect(sectionsFor(t, 'SELF').map((s) => s.id)).toEqual(['s1', 's3']);
    expect(sectionsFor(t, 'MANAGER').map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('computes answer progress and missing required questions', () => {
    expect(answerProgress(t, 'SELF', {})).toEqual({ total: 2, done: 0, missing: ['달성도', '역량'] });
    expect(answerProgress(t, 'SELF', { r: 3, c: { 협업: 4 } })).toEqual({ total: 2, done: 1, missing: ['역량'] });
    expect(answerProgress(t, 'MANAGER', { r: 3, c: { 협업: 4, 책임감: 5 }, m: '  ' })).toEqual({ total: 3, done: 2, missing: [] });
  });

  it('cleans empty answers', () => {
    expect(cleanAnswers({ a: '', b: 3, c: {}, d: 'x' })).toEqual({ b: 3, d: 'x' });
  });

  it('labels', () => {
    expect(ratingText(4, ['a', 'b', 'c', 'd', 'e'])).toBe('4 · d');
    expect(ratingText(null, [])).toBe('—');
    expect(dueLabel('2026-12-20', '2026-12-18')).toBe('D-2');
    expect(dueLabel('2026-12-20', '2026-12-20')).toBe('오늘 마감');
    expect(dueLabel('2026-12-20', '2026-12-22')).toBe('마감 2일 지남');
    expect(dueLabel(null, '2026-12-22')).toBeNull();
    expect(shares([1, 0, 3, 0, 0])).toEqual([25, 0, 75, 0, 0]);
    expect(shares([0, 0])).toEqual([0, 0]);
  });

  it('validates templates before saving', () => {
    expect(templateProblems({ name: '', sections: [] })).toEqual(['양식 이름을 입력하세요.', '섹션을 하나 이상 추가하세요.']);
    const okrOnly = { name: 'x', sections: [{ id: 's', title: 's', questions: [newQuestion('OKR')] }] };
    expect(templateProblems(okrOnly)).toContain('답변할 질문(등급·역량·서술)을 하나 이상 추가하세요.');
    const q = newQuestion('RATING');
    expect(q.scaleLabels).toHaveLength(5);
    expect(templateProblems({ name: 'x', sections: [{ id: 's', title: 's', questions: [{ ...q, title: '점수' }] }] })).toEqual([]);
  });
});
