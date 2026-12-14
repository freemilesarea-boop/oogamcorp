import {
  canNominate, canWriteKind, DEFAULT_TEMPLATE, dueOrderError, enabledStages, inReminderWindow, nextStage, normalizeTemplate, peerSummary, questionsFor,
  ratingDistribution, ReviewRuleError, validateAnswers,
} from './review-rules';

describe('review rules', () => {
  describe('normalizeTemplate', () => {
    it('assigns ids, keeps valid ones and defaults rating labels', () => {
      const t = normalizeTemplate({
        name: ' 양식 ',
        sections: [{ title: '성과', questions: [{ id: 'q1', type: 'RATING', title: '달성도' }, { id: 'q1', type: 'TEXT', title: '중복 id' }, { type: 'OKR', title: 'OKR' }] }],
      });
      expect(t.name).toBe('양식');
      expect(t.ratingLabels).toHaveLength(5);
      const qs = t.sections[0].questions;
      expect(qs[0].id).toBe('q1');
      expect(qs[1].id).not.toBe('q1');
      expect(qs[0].scaleLabels).toEqual(t.ratingLabels);
      expect(qs[2].required).toBeUndefined();
    });

    it('rejects invalid definitions', () => {
      expect(() => normalizeTemplate({ name: '', sections: [] })).toThrow(ReviewRuleError);
      expect(() => normalizeTemplate({ name: 'x', sections: [] })).toThrow('섹션');
      expect(() => normalizeTemplate({ name: 'x', sections: [{ title: 's', questions: [{ type: 'OKR', title: 'o' }] }] })).toThrow('답변할 질문');
      expect(() => normalizeTemplate({ name: 'x', sections: [{ title: 's', questions: [{ type: 'COMPETENCY', title: 'c', competencies: [] }] }] })).toThrow('역량');
      expect(() => normalizeTemplate({ name: 'x', ratingLabels: ['a'], sections: [{ title: 's', questions: [{ type: 'TEXT', title: 't' }] }] })).toThrow('5개');
      expect(() => normalizeTemplate({ name: 'x', sections: [{ title: 's', questions: [{ type: 'BAD', title: 't' }] }] })).toThrow('유형');
    });

    it('drops kinds list when it covers every kind', () => {
      const t = normalizeTemplate({ name: 'x', sections: [{ title: 's', questions: [{ type: 'TEXT', title: 't', kinds: ['SELF', 'PEER', 'MANAGER'] }, { type: 'TEXT', title: 'm', kinds: ['MANAGER'] }] }] });
      expect(t.sections[0].questions[0].kinds).toBeUndefined();
      expect(questionsFor(t, 'SELF').map((q) => q.title)).toEqual(['t']);
      expect(questionsFor(t, 'MANAGER').map((q) => q.title)).toEqual(['t', 'm']);
    });
  });

  describe('validateAnswers', () => {
    const t = DEFAULT_TEMPLATE;
    it('allows partial drafts but requires required questions on submit', () => {
      expect(validateAnswers(t, 'SELF', { achievement: 4 }, false)).toEqual({ achievement: 4 });
      expect(() => validateAnswers(t, 'SELF', { achievement: 4 }, true)).toThrow('필수');
      const full = { achievement: 4, highlights: '성과', competencies: { 협업: 4, '문제 해결': 3, 책임감: 5, 커뮤니케이션: 4 } };
      expect(validateAnswers(t, 'SELF', full, true)).toEqual(full);
      expect(() => validateAnswers(t, 'SELF', { ...full, competencies: { 협업: 4 } }, true)).toThrow('필수');
    });
    it('rejects unknown questions and bad values', () => {
      expect(() => validateAnswers(t, 'SELF', { nope: 1 }, false)).toThrow('양식에 없는');
      expect(() => validateAnswers(t, 'SELF', { strengths: 'x' }, false)).toThrow('양식에 없는'); // PEER·MANAGER 전용
      expect(() => validateAnswers(t, 'SELF', { achievement: 6 }, false)).toThrow('1~5');
      expect(() => validateAnswers(t, 'SELF', { achievement: 2.5 }, false)).toThrow('1~5');
      expect(() => validateAnswers(t, 'SELF', { competencies: { 없는역량: 3 } }, false)).toThrow('없는 역량');
      expect(() => validateAnswers(t, 'SELF', [], false)).toThrow('형식');
    });
    it('drops empty values', () => {
      expect(validateAnswers(t, 'SELF', { highlights: '  ', achievement: null }, false)).toEqual({});
    });
  });

  describe('stages', () => {
    const cfg = (status: string, peerEnabled = true, calibrationEnabled = true) => ({ status: status as never, peerEnabled, calibrationEnabled });
    it('skips disabled stages', () => {
      expect(enabledStages({ peerEnabled: false, calibrationEnabled: false })).toEqual(['DRAFT', 'SELF', 'MANAGER', 'RELEASED', 'CLOSED']);
      expect(nextStage(cfg('SELF', false))).toBe('MANAGER');
      expect(nextStage(cfg('MANAGER', true, false))).toBe('RELEASED');
      expect(nextStage(cfg('MANAGER'))).toBe('CALIBRATION');
      expect(nextStage(cfg('CLOSED'))).toBeNull();
      // 진행 중에 꺼진 단계에 있을 때도 다음으로
      expect(nextStage(cfg('PEER', false))).toBe('MANAGER');
    });
    it('writing windows', () => {
      expect(canWriteKind('SELF', cfg('SELF'))).toBe(true);
      expect(canWriteKind('SELF', cfg('PEER'))).toBe(true);
      expect(canWriteKind('SELF', cfg('MANAGER'))).toBe(false);
      expect(canWriteKind('PEER', cfg('PEER', false))).toBe(false);
      expect(canWriteKind('MANAGER', cfg('MANAGER'))).toBe(true);
      expect(canWriteKind('MANAGER', cfg('CALIBRATION'))).toBe(false);
      expect(canNominate(cfg('SELF'))).toBe(true);
      expect(canNominate(cfg('MANAGER'))).toBe(false);
      expect(canNominate(cfg('SELF', false))).toBe(false);
    });
    it('reminder window and due order', () => {
      expect(inReminderWindow('2026-12-20', '2026-12-17')).toBe(false);
      expect(inReminderWindow('2026-12-20', '2026-12-18')).toBe(true);
      expect(inReminderWindow('2026-12-20', '2026-12-20')).toBe(true);
      expect(inReminderWindow('2026-12-20', '2026-12-21')).toBe(false);
      expect(dueOrderError({ selfDueDate: '2026-12-10', managerDueDate: '2026-12-01' })).toBeTruthy();
      expect(dueOrderError({ selfDueDate: '2026-12-10', peerDueDate: null, managerDueDate: '2026-12-20' })).toBeNull();
    });
  });

  it('ratingDistribution groups by department', () => {
    const d = ratingDistribution([
      { department: '테크', rating: 3 }, { department: '테크', rating: 5 }, { department: null, rating: 1 }, { department: '테크', rating: null },
    ]);
    expect(d.overall.total).toBe(3);
    expect(d.overall.counts).toEqual([1, 0, 1, 0, 1]);
    const tech = d.departments.find((x) => x.department === '테크')!;
    expect(tech.total).toBe(2);
    expect(tech.average).toBe(4);
    expect(d.departments.find((x) => x.department === '부서 없음')?.counts[0]).toBe(1);
  });

  describe('peerSummary', () => {
    const t = DEFAULT_TEMPLATE;
    const a = (n: number, text: string) => ({ achievement: n, highlights: text, strengths: `강점 ${text}`, competencies: { 협업: n } });
    it('aggregates with 3+ responses and sorts texts', () => {
      const s = peerSummary(t, [a(5, '다'), a(3, '가'), a(4, '나')], false);
      expect(s.mode).toBe('AGGREGATED');
      expect(s.ratings[0]).toMatchObject({ questionId: 'achievement', average: 4, count: 3 });
      expect(s.competencies[0].items[0]).toMatchObject({ name: '협업', average: 4 });
      expect(s.texts.find((x) => x.questionId === 'highlights')?.answers).toEqual(['가', '나', '다']);
    });
    it('hides under 3 responses unless the cycle allows unattributed text', () => {
      expect(peerSummary(t, [a(5, '가'), a(1, '나')], false)).toMatchObject({ mode: 'HIDDEN', ratings: [], texts: [] });
      const s = peerSummary(t, [a(5, '가'), a(1, '나')], true);
      expect(s.mode).toBe('TEXT_ONLY');
      expect(s.ratings).toEqual([]);
      expect(s.competencies).toEqual([]);
      expect(s.texts.length).toBeGreaterThan(0);
      expect(peerSummary(t, [], true).mode).toBe('NONE');
    });
  });
});
