import {
  actionDef, AUTOMATION_RUN_STATUS_LABELS, describeTrigger, opsForType, renderTemplate, triggerDef,
  type AutomationAction, type AutomationActionType, type AutomationCondition, type AutomationField, type AutomationPreset, type AutomationRunStatus,
} from '@oogam/shared';
import type { AutomationRule } from './types';

export interface RuleDraft {
  name: string;
  description: string;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
}

export function emptyDraft(): RuleDraft {
  return { name: '', description: '', triggerType: 'task.created', triggerConfig: {}, conditions: [], actions: [emptyAction('notify')] };
}

export function defaultTriggerConfig(triggerType: string): Record<string, unknown> {
  const def = triggerDef(triggerType);
  if (def?.config === 'schedule') return { frequency: 'WEEKLY', weekdays: [1], time: '09:00' };
  if (def?.config === 'due_soon') return { daysBefore: 1 };
  return {};
}

export function fromRule(r: AutomationRule): RuleDraft {
  return {
    name: r.name, description: r.description ?? '', triggerType: r.triggerType, triggerConfig: r.triggerConfig ?? {},
    conditions: r.conditions ?? [], actions: r.actions ?? [],
  };
}

export function fromPreset(p: AutomationPreset): RuleDraft {
  return {
    name: p.name, description: p.description, triggerType: p.triggerType, triggerConfig: p.triggerConfig ?? defaultTriggerConfig(p.triggerType),
    conditions: structuredClone(p.conditions), actions: structuredClone(p.actions),
  };
}

export function toPayload(d: RuleDraft) {
  return {
    name: d.name.trim(), description: d.description.trim() || null, triggerType: d.triggerType, triggerConfig: d.triggerConfig,
    conditions: d.conditions, actions: d.actions,
  };
}

export function emptyAction(type: AutomationActionType): AutomationAction {
  switch (type) {
    case 'notify': return { type, recipients: { actor: true }, title: '', body: '' };
    case 'create_task': return { type, projectId: null, title: '', assignee: { mode: 'owner' }, dueOffsetDays: null };
    case 'create_project': return { type, name: '', managerField: null };
    case 'post_message': return { type, roomId: '', body: '' };
    case 'create_event': return { type, title: '', dayOffset: 1, time: '10:00', durationMinutes: 60, attendeeFields: [] };
    case 'add_comment': return { type, body: '' };
    case 'webhook': return { type, url: 'https://', sign: true };
  }
}

/** 트리거를 바꾸면 그 트리거에 없는 조건·사용자 항목을 정리한다 */
export function changeTrigger(d: RuleDraft, triggerType: string): RuleDraft {
  const def = triggerDef(triggerType);
  const keys = new Set(def?.fields.map((f) => f.key) ?? []);
  return { ...d, triggerType, triggerConfig: defaultTriggerConfig(triggerType), conditions: d.conditions.filter((c) => keys.has(c.field)) };
}

/** 커서 위치(없으면 끝)에 {{key}} 를 넣는다 */
export function insertPlaceholder(text: string, key: string, start?: number | null, end?: number | null): { text: string; cursor: number } {
  const token = `{{${key}}}`;
  const s = start ?? text.length;
  const e = end ?? s;
  return { text: text.slice(0, s) + token + text.slice(e), cursor: s + token.length };
}

export function newCondition(fields: AutomationField[]): AutomationCondition {
  const f = fields[0];
  return { field: f?.key ?? '', op: f ? opsForType(f.type)[0] : 'eq', value: f?.type === 'enum' && f.options ? Object.keys(f.options)[0] : '' };
}

export function needsValue(op: string): boolean {
  return op !== 'empty' && op !== 'not_empty';
}

/** 예시 사건으로 템플릿 미리보기 (화면 즉시 표시용) */
export function previewTemplate(tpl: string, triggerType: string): string {
  const def = triggerDef(triggerType);
  if (!def) return tpl;
  return renderTemplate(tpl, def.sample, def.fields);
}

export function actionsSummary(actions: { type: string }[]): string {
  return actions.map((a) => actionDef(a.type)?.label ?? a.type).join(' · ');
}

export function ruleSummary(r: Pick<AutomationRule, 'triggerType' | 'triggerConfig' | 'actions'>): string {
  return `${describeTrigger(r.triggerType, r.triggerConfig)} → ${actionsSummary(r.actions)}`;
}

export function userFields(triggerType: string, multi = true): AutomationField[] {
  return triggerDef(triggerType)?.fields.filter((f) => f.type === 'user' || (multi && f.type === 'users')) ?? [];
}

export const RUN_STATUS_VARIANT: Record<AutomationRunStatus, 'success' | 'danger' | 'warning' | 'info'> = { SUCCESS: 'success', FAILED: 'danger', PENDING: 'warning', RUNNING: 'info' };
export const runStatusLabel = (s: AutomationRunStatus) => AUTOMATION_RUN_STATUS_LABELS[s];

export function ruleState(r: Pick<AutomationRule, 'enabled' | 'pausedReason' | 'available'>): { label: string; variant: 'success' | 'muted' | 'warning' | 'danger' } {
  if (!r.available) return { label: '사용 불가', variant: 'danger' };
  if (r.enabled) return { label: '켜짐', variant: 'success' };
  if (r.pausedReason === 'RATE_LIMIT') return { label: '자동 중지(실행 한도)', variant: 'warning' };
  return { label: '꺼짐', variant: 'muted' };
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}
