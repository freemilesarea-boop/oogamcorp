import { AUTOMATION_PRESETS, evaluateConditions, triggerDef, validateRule } from '@oogam/shared';
import { describe, expect, it } from 'vitest';
import {
  changeTrigger, emptyAction, emptyDraft, fromPreset, insertPlaceholder, moveItem, newCondition, previewTemplate, ruleState, ruleSummary, toPayload,
} from './automation-utils';

describe('automation builder helpers', () => {
  it('inserts placeholders at the cursor', () => {
    expect(insertPlaceholder('안녕 님', 'creatorName', 3)).toEqual({ text: '안녕 {{creatorName}}님', cursor: 18 });
    expect(insertPlaceholder('abc', 'title')).toEqual({ text: 'abc{{title}}', cursor: 12 });
    expect(insertPlaceholder('a[sel]b', 'x', 1, 6).text).toBe('a{{x}}b');
  });
  it('previews templates with the trigger sample (escaped as plain text, length-limited)', () => {
    expect(previewTemplate('[완료] {{title}} / {{toStatus}}', 'task.status_changed')).toBe('[완료] 홈페이지 시안 검토 / 완료');
    expect(previewTemplate('{{unknown}}x', 'task.created')).toBe('x');
  });
  it('changing the trigger drops conditions on fields the new trigger lacks', () => {
    const d = { ...emptyDraft(), triggerType: 'task.status_changed', conditions: [{ field: 'toStatus', op: 'eq' as const, value: 'DONE' }, { field: 'title', op: 'contains' as const, value: 'x' }] };
    const next = changeTrigger(d, 'project.created');
    expect(next.conditions).toEqual([]);
    expect(changeTrigger(d, 'task.created').conditions.map((c) => c.field)).toEqual(['title']);
    expect(changeTrigger(d, 'schedule').triggerConfig).toEqual({ frequency: 'WEEKLY', weekdays: [1], time: '09:00' });
  });
  it('new conditions default to a valid comparison', () => {
    const def = triggerDef('task.status_changed')!;
    const c = newCondition(def.fields);
    expect(c).toEqual({ field: 'title', op: 'eq', value: '' });
    // 조건 평가는 서버와 같은 공용 로직
    expect(evaluateConditions([{ field: 'toStatus', op: 'eq', value: 'DONE' }], def.sample, def.fields).matched).toBe(true);
  });
  it('presets become valid drafts and payloads', () => {
    for (const p of AUTOMATION_PRESETS) {
      const d = fromPreset(p);
      expect(validateRule(toPayload(d))).toEqual([]);
    }
    const d = fromPreset(AUTOMATION_PRESETS[0]);
    d.actions.pop();
    expect(AUTOMATION_PRESETS[0].actions).toHaveLength(2); // 원본 템플릿은 그대로
  });
  it('empty actions need input before saving', () => {
    const d = { ...emptyDraft(), name: 'x', actions: [emptyAction('create_task')] };
    expect(validateRule(toPayload(d)).join()).toContain('업무 제목');
  });
  it('summaries and state labels', () => {
    expect(ruleSummary({ triggerType: 'task.due_soon', triggerConfig: { daysBefore: 2 }, actions: [{ type: 'notify', recipients: {}, title: '' }] })).toBe('업무 마감 2일 전 → 알림 보내기');
    expect(ruleSummary({ triggerType: 'schedule', triggerConfig: { frequency: 'WEEKLY', weekdays: [1, 3], time: '09:00' }, actions: [] })).toBe('매주 월·수 09:00 → ');
    expect(ruleState({ enabled: false, pausedReason: 'RATE_LIMIT', available: true }).label).toContain('자동 중지');
    expect(moveItem([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});
