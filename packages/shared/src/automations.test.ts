import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_PRESETS, evaluateCondition, evaluateConditions, nextScheduleAt, renderTemplate, requiredPermissionsFor, triggerAvailable, triggerDef,
  unknownPlaceholders, validateActions, validateConditions, validateRule, validateTriggerConfig, webhookUrlError,
} from './automations';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions';

const task = triggerDef('task.status_changed')!;
const payload = { title: '시안 검토', toStatus: 'DONE', fromStatus: 'REVIEW', dueDate: '2026-12-20', assigneeIds: ['u1', 'u2'], priority: 'HIGH', projectName: '' };

describe('automation conditions', () => {
  it('equals / not equals / contains / empty', () => {
    expect(evaluateCondition({ field: 'toStatus', op: 'eq', value: 'DONE' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'toStatus', op: 'neq', value: 'DONE' }, payload, task.fields)).toBe(false);
    expect(evaluateCondition({ field: 'title', op: 'contains', value: '검토' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'title', op: 'contains', value: '배포' }, payload, task.fields)).toBe(false);
    expect(evaluateCondition({ field: 'projectName', op: 'empty' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'projectId', op: 'empty' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'title', op: 'not_empty' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'assigneeIds', op: 'contains', value: 'u2' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'assigneeIds', op: 'contains', value: 'u3' }, payload, task.fields)).toBe(false);
  });
  it('greater / less for dates and numbers', () => {
    expect(evaluateCondition({ field: 'dueDate', op: 'gt', value: '2026-12-01' }, payload, task.fields)).toBe(true);
    expect(evaluateCondition({ field: 'dueDate', op: 'lt', value: '2026-12-01' }, payload, task.fields)).toBe(false);
    const due = triggerDef('task.due_soon')!;
    expect(evaluateCondition({ field: 'daysLeft', op: 'lt', value: 2 }, { daysLeft: 1 }, due.fields)).toBe(true);
    expect(evaluateCondition({ field: 'daysLeft', op: 'gt', value: '2' }, { daysLeft: 1 }, due.fields)).toBe(false);
    // 값이 없으면 크기 비교는 항상 거짓
    expect(evaluateCondition({ field: 'daysLeft', op: 'gt', value: 0 }, {}, due.fields)).toBe(false);
  });
  it('unknown fields never match; AND semantics', () => {
    expect(evaluateCondition({ field: 'nope', op: 'empty' }, payload, task.fields)).toBe(false);
    const r = evaluateConditions([{ field: 'toStatus', op: 'eq', value: 'DONE' }, { field: 'priority', op: 'eq', value: 'LOW' }], payload, task.fields);
    expect(r).toEqual({ matched: false, results: [true, false] });
    expect(evaluateConditions([], payload, task.fields).matched).toBe(true);
  });
  it('validates against the trigger field schema', () => {
    expect(validateConditions('task.status_changed', [{ field: 'toStatus', op: 'eq', value: 'DONE' }])).toEqual([]);
    expect(validateConditions('task.status_changed', [{ field: 'secret', op: 'eq', value: 'x' }])[0]).toContain('없는 항목');
    expect(validateConditions('task.status_changed', [{ field: 'toStatus', op: 'gt', value: 'DONE' }])[0]).toContain('쓸 수 없는 비교');
    expect(validateConditions('task.status_changed', [{ field: 'toStatus', op: 'eq', value: 'FINISHED' }])[0]).toContain('선택지');
    expect(validateConditions('task.status_changed', [{ field: 'dueDate', op: 'gt', value: '12/20' }])[0]).toContain('YYYY-MM-DD');
    expect(validateConditions('task.status_changed', [{ field: 'title', op: 'eq' }])[0]).toContain('값을 입력');
  });
});

describe('automation templates', () => {
  it('replaces placeholders, formats enums/users and drops unknown ones', () => {
    const out = renderTemplate('[{{toStatus}}] {{title}} / {{assigneeIds}} / {{missing}}!', payload, task.fields);
    expect(out).toBe('[완료] 시안 검토 / u1, u2 / !');
  });
  it('strips control characters, newlines inside values and limits lengths', () => {
    const long = 'a'.repeat(500);
    const out = renderTemplate('{{title}}', { title: `x\u0000y\nz${long}` }, task.fields);
    expect(out.startsWith('xy z')).toBe(true);
    expect(out.length).toBe(200);
    expect(renderTemplate('{{title}}{{title}}{{title}}', { title: long }, task.fields, { maxLength: 300 }).length).toBe(300);
  });
  it('no code execution: expressions are not evaluated', () => {
    expect(renderTemplate('{{ title.constructor }} {{constructor}} {{__proto__}} {{1+1}}', payload, task.fields)).toBe('  {{__proto__}} {{1+1}}');
    expect(renderTemplate('{{toString}}', payload, task.fields)).toBe('');
  });
  it('built-in today and placeholder validation', () => {
    expect(renderTemplate('{{today}}', {}, [], { now: new Date('2026-12-14T16:00:00Z') })).toBe('2026-12-15');
    expect(unknownPlaceholders('{{title}} {{nope}} {{today}}', task.fields)).toEqual(['nope']);
  });
});

describe('automation actions & rules', () => {
  it('validates action configs', () => {
    expect(validateActions('task.status_changed', [])).toHaveLength(1);
    expect(validateActions('task.status_changed', [{ type: 'notify', recipients: { fields: ['creatorId'] }, title: '완료 {{title}}' }])).toEqual([]);
    expect(validateActions('task.status_changed', [{ type: 'notify', recipients: {}, title: 'x' }])[0]).toContain('받는 사람');
    expect(validateActions('task.status_changed', [{ type: 'notify', recipients: { fields: ['title'] }, title: 'x' }])[0]).toContain('사용자 항목');
    expect(validateActions('task.status_changed', [{ type: 'notify', recipients: { actor: true }, title: '{{nope}}' }])[0]).toContain('{{nope}}');
    expect(validateActions('task.status_changed', [{ type: 'notify', recipients: { actor: true }, title: 'x', link: 'https://evil.example' }])[0]).toContain('내부 주소');
    expect(validateActions('inquiry.received', [{ type: 'add_comment', body: 'x' }])[0]).toContain('댓글을 달 대상');
    expect(validateActions('task.created', [{ type: 'create_task', title: 'x', assignee: { mode: 'field', field: 'assigneeIds' }, dueOffsetDays: 3 }])).toEqual([]);
    expect(validateActions('task.created', [{ type: 'webhook', url: 'http://example.com' }])[0]).toContain('https');
    expect(validateActions('task.created', [{ type: 'run_script' }])[0]).toContain('알 수 없는');
  });
  it('webhook url rules', () => {
    expect(webhookUrlError('https://hooks.example.com/x')).toBeNull();
    expect(webhookUrlError('https://user:pw@hooks.example.com')).toContain('사용자 정보');
    expect(webhookUrlError('https://hooks.example.com:8443/x')).toContain('443');
    expect(webhookUrlError('ftp://x')).toContain('https');
  });
  it('trigger config + whole rule + presets are valid', () => {
    expect(validateTriggerConfig('schedule', { frequency: 'WEEKLY', weekdays: [], time: '09:00' })[0]).toContain('요일');
    expect(validateTriggerConfig('schedule', { frequency: 'DAILY', time: '09:10' })[0]).toContain('15분');
    expect(validateTriggerConfig('task.due_soon', { daysBefore: 40 })).toHaveLength(1);
    for (const p of AUTOMATION_PRESETS) expect(validateRule({ name: p.name, ...p })).toEqual([]);
  });
  it('permissions: owner needs automations.manage + trigger read + action perms', () => {
    expect(requiredPermissionsFor('inquiry.received', [{ type: 'webhook' }, { type: 'create_task' }]).sort()).toEqual(['automations.manage', 'cms.inquiries', 'integrations.manage', 'tasks.write'].sort());
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).toContain('automations.read');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('automations.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).toContain('automations.manage');
  });
  it('backoffice triggers are hidden when the module is disabled', () => {
    const disabled = ['finance.', 'approvals.', 'crm.', 'hr.sensitive.'];
    expect(triggerAvailable(triggerDef('crm.contract_signed')!, disabled)).toBe(false);
    expect(triggerAvailable(triggerDef('approval.approved')!, disabled)).toBe(false);
    expect(triggerAvailable(triggerDef('hr.employee_joined')!, disabled)).toBe(false);
    expect(triggerAvailable(triggerDef('task.created')!, disabled)).toBe(true);
    expect(triggerAvailable(triggerDef('crm.contract_signed')!, [])).toBe(true);
  });
});

describe('schedule', () => {
  it('daily at KST time', () => {
    // 2026-12-14 08:00 KST = 2026-12-13T23:00Z → 같은 날 09:00 KST = 00:00Z
    expect(nextScheduleAt({ frequency: 'DAILY', time: '09:00' }, new Date('2026-12-13T23:00:00Z'))?.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(nextScheduleAt({ frequency: 'DAILY', time: '09:00' }, new Date('2026-12-14T00:00:00Z'))?.toISOString()).toBe('2026-12-15T00:00:00.000Z');
  });
  it('weekly on chosen weekdays (2026-12-14 is a Monday)', () => {
    expect(nextScheduleAt({ frequency: 'WEEKLY', weekdays: [5], time: '18:30' }, new Date('2026-12-14T00:00:00Z'))?.toISOString()).toBe('2026-12-18T09:30:00.000Z');
    expect(nextScheduleAt({ frequency: 'WEEKLY', weekdays: [1], time: '09:00' }, new Date('2026-12-14T00:00:00Z'))?.toISOString()).toBe('2026-12-21T00:00:00.000Z');
    expect(nextScheduleAt({ frequency: 'WEEKLY', weekdays: [], time: '09:00' }, new Date())).toBeNull();
    expect(nextScheduleAt({ frequency: 'DAILY', time: '9시' }, new Date())).toBeNull();
  });
});
