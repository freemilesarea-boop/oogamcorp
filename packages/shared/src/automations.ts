import type { PermissionKey } from './permissions';
import { APPROVAL_TYPE_LABELS, PRIORITY_LABELS, TASK_STATUS_LABELS } from './labels';

/**
 * 12단계: 업무 자동화 규칙 ("이런 일이 생기면 → 이렇게 한다")
 * 서버(API)와 화면(Web)이 같은 정의를 쓴다: 트리거별 입력 필드, 조건 평가, 템플릿 치환, 규칙 검증, 예약 시각 계산.
 * 코드 실행은 없다 — 조건은 정해진 비교 연산자만, 템플릿은 {{필드}} 치환만 지원한다.
 */

// ───────────── 필드·트리거 ─────────────

export type AutomationFieldType = 'string' | 'number' | 'date' | 'datetime' | 'boolean' | 'id' | 'user' | 'users' | 'enum';

export interface AutomationField {
  key: string;
  label: string;
  type: AutomationFieldType;
  /** enum 선택지 (값 → 표시 이름) */
  options?: Record<string, string>;
}

export type AutomationTriggerKey =
  | 'task.created'
  | 'task.status_changed'
  | 'task.due_soon'
  | 'project.created'
  | 'crm.contract_signed'
  | 'crm.client_created'
  | 'approval.approved'
  | 'approval.rejected'
  | 'inquiry.received'
  | 'survey.closed'
  | 'booking.confirmed'
  | 'hr.employee_joined'
  | 'schedule';

export interface AutomationTriggerDef {
  key: AutomationTriggerKey;
  label: string;
  group: string;
  description: string;
  /** 규칙 소유자가 이 사건의 내용을 볼 수 있어야 한다 (저장·실행 시 모두 확인) */
  requiredPermission: PermissionKey;
  /** 이 접두사의 기능이 배포에서 꺼져 있으면(DISABLED_PERMISSION_PREFIXES) 트리거를 숨기고 실행하지 않는다 (백오피스 모듈) */
  modulePrefix?: string;
  fields: AutomationField[];
  sample: Record<string, unknown>;
  /** '댓글 달기' 작업이 가능한 대상 (payload 의 id 필드) */
  entity?: { type: 'TASK' | 'PROJECT'; idField: string };
  /** 추가 설정 종류 */
  config?: 'schedule' | 'due_soon';
}

const TASK_STATUS_OPTIONS: Record<string, string> = { ...TASK_STATUS_LABELS };
const PRIORITY_OPTIONS: Record<string, string> = { ...PRIORITY_LABELS };
export const INQUIRY_CATEGORY_LABELS: Record<string, string> = { PROJECT: '프로젝트', PARTNERSHIP: '제휴·파트너십', CAREER: '채용', PRESS: '언론', GENERAL: '기타' };
export const CLIENT_KIND_LABELS: Record<string, string> = { STORE: '매장', FRANCHISE_HQ: '가맹본사', PARTNER: '파트너', VENDOR: '공급처', INDIVIDUAL: '개인', OTHER: '기타' };
export const WEEKDAY_LABELS: Record<string, string> = { '0': '일', '1': '월', '2': '화', '3': '수', '4': '목', '5': '금', '6': '토' };

const taskFields: AutomationField[] = [
  { key: 'title', label: '업무 제목', type: 'string' },
  { key: 'taskId', label: '업무 ID', type: 'id' },
  { key: 'projectId', label: '프로젝트 ID', type: 'id' },
  { key: 'projectName', label: '프로젝트 이름', type: 'string' },
  { key: 'status', label: '상태', type: 'enum', options: TASK_STATUS_OPTIONS },
  { key: 'priority', label: '우선순위', type: 'enum', options: PRIORITY_OPTIONS },
  { key: 'dueDate', label: '마감일', type: 'date' },
  { key: 'assigneeIds', label: '담당자', type: 'users' },
  { key: 'assigneeNames', label: '담당자 이름', type: 'string' },
  { key: 'creatorId', label: '요청자(작성자)', type: 'user' },
  { key: 'creatorName', label: '요청자 이름', type: 'string' },
];
const taskSample = {
  taskId: '00000000-0000-4000-8000-000000000001', title: '홈페이지 시안 검토', projectId: '00000000-0000-4000-8000-000000000002', projectName: '리브랜딩',
  status: 'TODO', priority: 'HIGH', dueDate: '2026-12-20', assigneeIds: [], assigneeNames: '김담당', creatorId: null, creatorName: '이요청',
};
const approvalFields = (who: string): AutomationField[] => [
  { key: 'title', label: '문서 제목', type: 'string' },
  { key: 'number', label: '문서 번호', type: 'string' },
  { key: 'approvalId', label: '결재 문서 ID', type: 'id' },
  { key: 'type', label: '결재 종류', type: 'enum', options: { ...APPROVAL_TYPE_LABELS } },
  { key: 'requesterId', label: '기안자', type: 'user' },
  { key: 'requesterName', label: '기안자 이름', type: 'string' },
  { key: 'approverId', label: who, type: 'user' },
  { key: 'approverName', label: `${who} 이름`, type: 'string' },
];
const approvalSample = {
  approvalId: '00000000-0000-4000-8000-000000000010', number: 'AP-2026-0001', title: '장비 구매 품의', type: 'PURCHASE',
  requesterId: null, requesterName: '이기안', approverId: null, approverName: '박결재',
};

export const AUTOMATION_TRIGGERS: AutomationTriggerDef[] = [
  {
    key: 'task.created', label: '업무가 만들어지면', group: '프로젝트·업무', description: '프로젝트 업무나 개인 업무가 새로 만들어졌을 때',
    requiredPermission: 'projects.read', fields: taskFields, sample: taskSample, entity: { type: 'TASK', idField: 'taskId' },
  },
  {
    key: 'task.status_changed', label: '업무 상태가 바뀌면', group: '프로젝트·업무', description: '업무 상태가 바뀌었을 때 (예: 완료로 변경)',
    requiredPermission: 'projects.read',
    fields: [
      ...taskFields,
      { key: 'fromStatus', label: '이전 상태', type: 'enum', options: TASK_STATUS_OPTIONS },
      { key: 'toStatus', label: '바뀐 상태', type: 'enum', options: TASK_STATUS_OPTIONS },
      { key: 'actorId', label: '변경한 사람', type: 'user' },
      { key: 'actorName', label: '변경한 사람 이름', type: 'string' },
    ],
    sample: { ...taskSample, status: 'DONE', fromStatus: 'IN_PROGRESS', toStatus: 'DONE', actorId: null, actorName: '김담당' },
    entity: { type: 'TASK', idField: 'taskId' },
  },
  {
    key: 'task.due_soon', label: '업무 마감이 다가오면', group: '프로젝트·업무', description: '완료되지 않은 업무의 마감일이 정한 날짜만큼 남았을 때 (15분마다 확인, 업무당 1번)',
    requiredPermission: 'projects.read', config: 'due_soon',
    fields: [...taskFields, { key: 'daysLeft', label: '남은 날', type: 'number' }],
    sample: { ...taskSample, daysLeft: 1 }, entity: { type: 'TASK', idField: 'taskId' },
  },
  {
    key: 'project.created', label: '프로젝트가 만들어지면', group: '프로젝트·업무', description: '새 프로젝트가 만들어졌을 때',
    requiredPermission: 'projects.read',
    fields: [
      { key: 'name', label: '프로젝트 이름', type: 'string' },
      { key: 'projectKey', label: '프로젝트 키', type: 'string' },
      { key: 'projectId', label: '프로젝트 ID', type: 'id' },
      { key: 'priority', label: '우선순위', type: 'enum', options: PRIORITY_OPTIONS },
      { key: 'managerId', label: '프로젝트 관리자', type: 'user' },
      { key: 'managerName', label: '관리자 이름', type: 'string' },
      { key: 'creatorId', label: '만든 사람', type: 'user' },
      { key: 'creatorName', label: '만든 사람 이름', type: 'string' },
    ],
    sample: { projectId: '00000000-0000-4000-8000-000000000002', projectKey: 'P001', name: '리브랜딩', priority: 'MEDIUM', managerId: null, managerName: '박관리', creatorId: null, creatorName: '박관리' },
    entity: { type: 'PROJECT', idField: 'projectId' },
  },
  {
    key: 'crm.contract_signed', label: '계약이 체결되면', group: '거래처·계약', description: '계약이 "진행 중" 상태로 등록되거나 바뀌었을 때',
    requiredPermission: 'crm.read', modulePrefix: 'crm.',
    fields: [
      { key: 'title', label: '계약 이름', type: 'string' },
      { key: 'number', label: '계약 번호', type: 'string' },
      { key: 'contractId', label: '계약 ID', type: 'id' },
      { key: 'clientId', label: '거래처 ID', type: 'id' },
      { key: 'clientName', label: '거래처 이름', type: 'string' },
      { key: 'ownerId', label: '계약 담당자', type: 'user' },
      { key: 'ownerName', label: '담당자 이름', type: 'string' },
      { key: 'startDate', label: '시작일', type: 'date' },
      { key: 'endDate', label: '종료일', type: 'date' },
    ],
    sample: { contractId: '00000000-0000-4000-8000-000000000020', number: 'CT-2026-0001', title: '연간 유지보수', clientId: '00000000-0000-4000-8000-000000000021', clientName: '오감상사', ownerId: null, ownerName: '최영업', startDate: '2027-01-01', endDate: '2027-12-31' },
  },
  {
    key: 'crm.client_created', label: '거래처가 등록되면', group: '거래처·계약', description: '새 거래처가 등록되었을 때',
    requiredPermission: 'crm.read', modulePrefix: 'crm.',
    fields: [
      { key: 'name', label: '거래처 이름', type: 'string' },
      { key: 'clientId', label: '거래처 ID', type: 'id' },
      { key: 'kind', label: '거래처 종류', type: 'enum', options: CLIENT_KIND_LABELS },
      { key: 'ownerId', label: '거래처 담당자', type: 'user' },
      { key: 'ownerName', label: '담당자 이름', type: 'string' },
      { key: 'creatorId', label: '등록한 사람', type: 'user' },
    ],
    sample: { clientId: '00000000-0000-4000-8000-000000000021', name: '오감상사', kind: 'STORE', ownerId: null, ownerName: '최영업', creatorId: null },
  },
  {
    key: 'approval.approved', label: '결재가 최종 승인되면', group: '전자결재', description: '결재 문서가 마지막 결재자까지 승인되었을 때',
    requiredPermission: 'approvals.read_all', modulePrefix: 'approvals.', fields: approvalFields('최종 결재자'), sample: approvalSample,
  },
  {
    key: 'approval.rejected', label: '결재가 반려되면', group: '전자결재', description: '결재 문서가 반려되었을 때',
    requiredPermission: 'approvals.read_all', modulePrefix: 'approvals.', fields: approvalFields('반려한 사람'), sample: approvalSample,
  },
  {
    key: 'inquiry.received', label: '홈페이지 문의가 접수되면', group: '홈페이지', description: '공개 홈페이지 문의가 접수되었을 때 (스팸 제외, 이름·연락처·내용은 전달하지 않음)',
    requiredPermission: 'cms.inquiries',
    fields: [
      { key: 'category', label: '문의 분류', type: 'enum', options: INQUIRY_CATEGORY_LABELS },
      { key: 'categoryLabel', label: '문의 분류 이름', type: 'string' },
      { key: 'company', label: '회사명', type: 'string' },
      { key: 'inquiryId', label: '문의 ID', type: 'id' },
    ],
    sample: { inquiryId: '00000000-0000-4000-8000-000000000030', category: 'PROJECT', categoryLabel: '프로젝트', company: '샘플컴퍼니' },
  },
  {
    key: 'survey.closed', label: '설문이 마감되면', group: '설문·예약', description: '설문·투표가 마감되었을 때 (직접 마감·자동 마감)',
    requiredPermission: 'surveys.read',
    fields: [
      { key: 'title', label: '설문 제목', type: 'string' },
      { key: 'surveyId', label: '설문 ID', type: 'id' },
      { key: 'kind', label: '종류', type: 'enum', options: { SURVEY: '설문', POLL: '공지 투표' } },
      { key: 'authorId', label: '만든 사람', type: 'user' },
      { key: 'authorName', label: '만든 사람 이름', type: 'string' },
      { key: 'responseCount', label: '응답 수', type: 'number' },
      { key: 'auto', label: '자동 마감', type: 'boolean' },
    ],
    sample: { surveyId: '00000000-0000-4000-8000-000000000040', title: '연말 행사 설문', kind: 'SURVEY', authorId: null, authorName: '박인사', responseCount: 12, auto: false },
  },
  {
    key: 'booking.confirmed', label: '예약이 확정되면', group: '설문·예약', description: '회의실·장비 예약이 확정되었을 때 (바로 확정·승인)',
    requiredPermission: 'reservations.read',
    fields: [
      { key: 'title', label: '예약 제목', type: 'string' },
      { key: 'bookingId', label: '예약 ID', type: 'id' },
      { key: 'resourceName', label: '자원 이름', type: 'string' },
      { key: 'startAt', label: '시작', type: 'datetime' },
      { key: 'endAt', label: '종료', type: 'datetime' },
      { key: 'organizerId', label: '예약한 사람', type: 'user' },
      { key: 'organizerName', label: '예약한 사람 이름', type: 'string' },
    ],
    sample: { bookingId: '00000000-0000-4000-8000-000000000050', title: '주간 회의', resourceName: '대회의실', startAt: '2026-12-21T01:00:00.000Z', endAt: '2026-12-21T02:00:00.000Z', organizerId: null, organizerName: '김예약' },
  },
  {
    key: 'hr.employee_joined', label: '새 직원이 입사하면', group: '인사', description: '입사 체크리스트가 시작되었을 때',
    requiredPermission: 'employees.manage', modulePrefix: 'hr.sensitive.',
    fields: [
      { key: 'name', label: '입사자 이름', type: 'string' },
      { key: 'userId', label: '입사자', type: 'user' },
      { key: 'departmentName', label: '부서', type: 'string' },
      { key: 'startDate', label: '입사일', type: 'date' },
    ],
    sample: { userId: null, name: '신입사원', departmentName: '테크', startDate: '2027-01-02' },
  },
  {
    key: 'schedule', label: '정해진 시각마다', group: '일정', description: '매일 또는 매주 지정한 요일·시각(한국 시간)에 (15분 단위로 확인)',
    requiredPermission: 'workspace.access', config: 'schedule',
    fields: [
      { key: 'date', label: '실행 날짜', type: 'date' },
      { key: 'weekday', label: '요일', type: 'enum', options: WEEKDAY_LABELS },
      { key: 'time', label: '시각', type: 'string' },
    ],
    sample: { date: '2026-12-21', weekday: '1', time: '09:00' },
  },
];

export const AUTOMATION_TRIGGER_KEYS = AUTOMATION_TRIGGERS.map((t) => t.key);

export function triggerDef(key: string): AutomationTriggerDef | undefined {
  return AUTOMATION_TRIGGERS.find((t) => t.key === key);
}

/** 배포에서 꺼 둔 기능(DISABLED_PERMISSION_PREFIXES)을 반영해 이 트리거를 쓸 수 있는지 */
export function triggerAvailable(def: AutomationTriggerDef, disabledPrefixes: readonly string[]): boolean {
  const perms = [def.requiredPermission, ...(def.modulePrefix ? [def.modulePrefix] : [])];
  return !perms.some((p) => disabledPrefixes.some((d) => p.startsWith(d)));
}

// ───────────── 트리거 설정 ─────────────

export interface ScheduleConfig {
  frequency: 'DAILY' | 'WEEKLY';
  /** 0(일)~6(토). WEEKLY 일 때 필수, DAILY 는 비우면 매일 */
  weekdays?: number[];
  /** HH:MM (한국 시간, 15분 단위) */
  time: string;
}
export interface DueSoonConfig {
  /** 마감 며칠 전 (0 = 마감 당일) */
  daysBefore: number;
}

const KST_MS = 9 * 3600_000;

/** 다음 예약 실행 시각 (after 보다 뒤, 한국 시간 기준). 설정이 잘못되면 null */
export function nextScheduleAt(cfg: ScheduleConfig, after: Date): Date | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(cfg.time ?? '');
  if (!m) return null;
  const days = cfg.frequency === 'WEEKLY' || cfg.weekdays?.length ? new Set(cfg.weekdays ?? []) : null;
  if (days && days.size === 0) return null;
  const kstNow = new Date(after.getTime() + KST_MS);
  const base = Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate());
  for (let i = 0; i <= 8; i++) {
    const dayStart = base + i * 86_400_000;
    const weekday = new Date(dayStart).getUTCDay();
    if (days && !days.has(weekday)) continue;
    const at = dayStart + Number(m[1]) * 3600_000 + Number(m[2]) * 60_000 - KST_MS;
    if (at > after.getTime()) return new Date(at);
  }
  return null;
}

/** 한국 날짜 (YYYY-MM-DD) */
export function kstYmd(d: Date): string {
  return new Date(d.getTime() + KST_MS).toISOString().slice(0, 10);
}

// ───────────── 조건 ─────────────

export type ConditionOp = 'eq' | 'neq' | 'contains' | 'gt' | 'lt' | 'empty' | 'not_empty';
export const CONDITION_OP_LABELS: Record<ConditionOp, string> = {
  eq: '같음', neq: '같지 않음', contains: '포함', gt: '보다 큼(이후)', lt: '보다 작음(이전)', empty: '비어 있음', not_empty: '비어 있지 않음',
};

export interface AutomationCondition {
  field: string;
  op: ConditionOp;
  value?: string | number | boolean | null;
}

/** 필드 종류별 허용 연산자 */
export function opsForType(type: AutomationFieldType): ConditionOp[] {
  switch (type) {
    case 'string': return ['eq', 'neq', 'contains', 'empty', 'not_empty'];
    case 'number': case 'date': case 'datetime': return ['eq', 'neq', 'gt', 'lt', 'empty', 'not_empty'];
    case 'boolean': return ['eq', 'neq'];
    case 'users': return ['contains', 'empty', 'not_empty'];
    default: return ['eq', 'neq', 'empty', 'not_empty'];
  }
}

export const MAX_CONDITIONS = 10;
export const MAX_ACTIONS = 10;

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function comparable(v: unknown, type: AutomationFieldType): number | string | null {
  if (v === null || v === undefined || v === '') return null;
  if (type === 'number') {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'date') return String(v).slice(0, 10);
  if (type === 'datetime') {
    const t = Date.parse(String(v));
    return Number.isFinite(t) ? t : null;
  }
  return String(v);
}

/** 조건 하나 평가 (필드 정의가 없으면 false) */
export function evaluateCondition(cond: AutomationCondition, payload: Record<string, unknown>, fields: AutomationField[]): boolean {
  const field = fields.find((f) => f.key === cond.field);
  if (!field) return false;
  const actual = payload[cond.field];
  if (cond.op === 'empty') return isEmpty(actual);
  if (cond.op === 'not_empty') return !isEmpty(actual);
  if (field.type === 'users') {
    if (cond.op !== 'contains') return false;
    return Array.isArray(actual) && actual.map(String).includes(String(cond.value ?? ''));
  }
  if (field.type === 'boolean') {
    const want = cond.value === true || cond.value === 'true';
    const got = actual === true || actual === 'true';
    return cond.op === 'eq' ? got === want : cond.op === 'neq' ? got !== want : false;
  }
  if (cond.op === 'contains') {
    if (isEmpty(actual)) return false;
    return String(actual).toLowerCase().includes(String(cond.value ?? '').toLowerCase());
  }
  const a = comparable(actual, field.type);
  const b = comparable(cond.value, field.type);
  if (cond.op === 'eq') return a !== null && b !== null && (typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : a === b);
  if (cond.op === 'neq') return !(a !== null && b !== null && (typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : a === b));
  if (a === null || b === null) return false;
  if (cond.op === 'gt') return a > b;
  if (cond.op === 'lt') return a < b;
  return false;
}

/** 조건 목록(AND) 평가 — 각 조건 결과도 함께 돌려준다 (테스트 실행 화면용) */
export function evaluateConditions(conds: AutomationCondition[], payload: Record<string, unknown>, fields: AutomationField[]): { matched: boolean; results: boolean[] } {
  const results = conds.map((c) => evaluateCondition(c, payload, fields));
  return { matched: results.every(Boolean), results };
}

export function validateConditions(triggerKey: string, conds: unknown): string[] {
  const def = triggerDef(triggerKey);
  if (!def) return ['알 수 없는 트리거입니다.'];
  if (!Array.isArray(conds)) return ['조건 형식이 올바르지 않습니다.'];
  if (conds.length > MAX_CONDITIONS) return [`조건은 최대 ${MAX_CONDITIONS}개입니다.`];
  const errors: string[] = [];
  conds.forEach((raw, i) => {
    const c = raw as AutomationCondition;
    const n = `조건 ${i + 1}`;
    const field = def.fields.find((f) => f.key === c?.field);
    if (!field) return void errors.push(`${n}: 이 트리거에 없는 항목입니다.`);
    if (!opsForType(field.type).includes(c.op)) return void errors.push(`${n}: '${field.label}' 항목에 쓸 수 없는 비교입니다.`);
    if (c.op === 'empty' || c.op === 'not_empty') return;
    const v = c.value;
    if (v === undefined || v === null || v === '') return void errors.push(`${n}: 비교할 값을 입력하세요.`);
    if (typeof v === 'string' && v.length > 200) return void errors.push(`${n}: 값은 200자 이하여야 합니다.`);
    if (field.type === 'number' && !Number.isFinite(Number(v))) errors.push(`${n}: 숫자를 입력하세요.`);
    if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) errors.push(`${n}: 날짜는 YYYY-MM-DD 형식이어야 합니다.`);
    if (field.type === 'datetime' && !Number.isFinite(Date.parse(String(v)))) errors.push(`${n}: 날짜·시각 형식이 올바르지 않습니다.`);
    if (field.type === 'enum' && field.options && !(String(v) in field.options)) errors.push(`${n}: 선택지에 없는 값입니다.`);
  });
  return errors;
}

// ───────────── 템플릿 ─────────────

export const TEMPLATE_VALUE_MAX = 200;
const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9_.]{0,40})\s*\}\}/g;

/** 제어 문자 제거 + 길이 제한 (값 하나) */
function cleanValue(v: string, max = TEMPLATE_VALUE_MAX): string {
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s*\n\s*/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function formatValue(v: unknown, field: AutomationField | undefined): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map((x) => formatValue(x, undefined)).filter(Boolean).join(', ');
  if (field?.type === 'enum' && field.options && String(v) in field.options) return field.options[String(v)];
  if (field?.type === 'boolean' || typeof v === 'boolean') return v === true || v === 'true' ? '예' : '아니요';
  if (field?.type === 'datetime') {
    const t = Date.parse(String(v));
    if (Number.isFinite(t)) {
      const k = new Date(t + KST_MS).toISOString();
      return `${k.slice(0, 10)} ${k.slice(11, 16)}`;
    }
  }
  if (typeof v === 'object') return '';
  return String(v);
}

/**
 * {{필드}} 치환. 없는 필드는 빈 문자열, 값마다 제어 문자 제거·200자 제한, 결과는 maxLength 로 자른다.
 * 내장 값: {{today}} (한국 날짜). 표현식·함수 호출은 지원하지 않는다(코드 실행 없음).
 */
export function renderTemplate(tpl: string, payload: Record<string, unknown>, fields: AutomationField[], opts: { maxLength?: number; now?: Date } = {}): string {
  const max = opts.maxLength ?? 1000;
  const out = String(tpl ?? '').replace(PLACEHOLDER, (_m, key: string) => {
    if (key === 'today') return kstYmd(opts.now ?? new Date());
    if (!Object.prototype.hasOwnProperty.call(payload, key)) return '';
    return cleanValue(formatValue(payload[key], fields.find((f) => f.key === key)));
  });
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/** 템플릿에 쓰인 자리표시자 중 트리거에 없는 것 */
export function unknownPlaceholders(tpl: string, fields: AutomationField[]): string[] {
  const out = new Set<string>();
  for (const m of String(tpl ?? '').matchAll(PLACEHOLDER)) if (m[1] !== 'today' && !fields.some((f) => f.key === m[1])) out.add(m[1]);
  return [...out];
}

// ───────────── 작업 ─────────────

export type AutomationActionType = 'notify' | 'create_task' | 'create_project' | 'post_message' | 'create_event' | 'add_comment' | 'webhook';

export interface NotifyRecipients {
  users?: string[];
  /** 역할 키 (OWNER/EXECUTIVE/MANAGER/EMPLOYEE/GUEST) */
  roles?: string[];
  departments?: string[];
  /** 사건을 일으킨 사람 */
  actor?: boolean;
  /** payload 의 사용자 필드 (user / users) */
  fields?: string[];
}

export type AutomationAction =
  | { type: 'notify'; recipients: NotifyRecipients; title: string; body?: string; link?: string }
  | {
      type: 'create_task'; projectId?: string | null; title: string; description?: string;
      assignee?: { mode: 'none' | 'owner' | 'actor' | 'user' | 'field'; userId?: string; field?: string };
      dueOffsetDays?: number | null; priority?: string;
    }
  | { type: 'create_project'; name: string; description?: string; managerField?: string | null }
  | { type: 'post_message'; roomId: string; body: string }
  | { type: 'create_event'; title: string; description?: string; dayOffset: number; time: string; durationMinutes: number; attendeeFields?: string[]; attendeeUserIds?: string[] }
  | { type: 'add_comment'; body: string }
  | { type: 'webhook'; url: string; sign?: boolean };

export interface AutomationActionDef {
  type: AutomationActionType;
  label: string;
  description: string;
  /** 규칙 소유자가 실행 시점에 가지고 있어야 하는 권한 */
  permissions: PermissionKey[];
}

export const AUTOMATION_ACTIONS: AutomationActionDef[] = [
  { type: 'notify', label: '알림 보내기', description: '지정한 사람·역할·부서·사건 관련자에게 인앱 알림', permissions: ['workspace.access'] },
  { type: 'create_task', label: '업무 만들기', description: '프로젝트(또는 개인) 업무를 만들고 담당자를 지정', permissions: ['tasks.write'] },
  { type: 'create_project', label: '프로젝트 만들기', description: '새 프로젝트를 만들고 관리자를 지정', permissions: ['projects.write'] },
  { type: 'post_message', label: '메신저 채널에 글 남기기', description: '규칙 소유자 이름으로 채널에 메시지 게시', permissions: ['workspace.access'] },
  { type: 'create_event', label: '캘린더 일정 만들기', description: '며칠 뒤 지정 시각에 일정 등록', permissions: ['calendar.write'] },
  { type: 'add_comment', label: '댓글 달기', description: '사건이 일어난 업무·프로젝트에 댓글', permissions: ['workspace.access'] },
  { type: 'webhook', label: '외부 주소로 보내기(웹훅)', description: 'https 주소로 JSON POST (서명 선택). 외부 연동 관리 권한 필요', permissions: ['integrations.manage'] },
];

export function actionDef(type: string): AutomationActionDef | undefined {
  return AUTOMATION_ACTIONS.find((a) => a.type === type);
}

export const TEMPLATE_LIMITS = { title: 200, body: 2000, name: 100 } as const;
export const ROLE_KEYS = ['OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'GUEST'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** https 만, 사용자 정보·비표준 포트 없이 (DNS 기반 내부망 차단은 서버에서 실행 시 한 번 더) */
export function webhookUrlError(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return '주소 형식이 올바르지 않습니다.';
  }
  if (u.protocol !== 'https:') return 'https 주소만 사용할 수 있습니다.';
  if (u.username || u.password) return '주소에 사용자 정보를 넣을 수 없습니다.';
  if (u.port && u.port !== '443') return '기본 포트(443)만 사용할 수 있습니다.';
  if (url.length > 500) return '주소는 500자 이하여야 합니다.';
  return null;
}

function userFieldKeys(def: AutomationTriggerDef, multi = true): string[] {
  return def.fields.filter((f) => f.type === 'user' || (multi && f.type === 'users')).map((f) => f.key);
}

function textError(n: string, label: string, v: unknown, max: number, required: boolean, def: AutomationTriggerDef): string[] {
  if (v === undefined || v === null || v === '') return required ? [`${n}: ${label}을(를) 입력하세요.`] : [];
  if (typeof v !== 'string') return [`${n}: ${label} 형식이 올바르지 않습니다.`];
  if (v.length > max) return [`${n}: ${label}은(는) ${max}자 이하여야 합니다.`];
  const unknown = unknownPlaceholders(v, def.fields);
  return unknown.length ? [`${n}: ${label}에 없는 항목 {{${unknown.join('}}, {{')}}} 이(가) 있습니다.`] : [];
}

export function validateActions(triggerKey: string, actions: unknown): string[] {
  const def = triggerDef(triggerKey);
  if (!def) return ['알 수 없는 트리거입니다.'];
  if (!Array.isArray(actions) || actions.length === 0) return ['실행할 작업을 하나 이상 추가하세요.'];
  if (actions.length > MAX_ACTIONS) return [`작업은 최대 ${MAX_ACTIONS}개입니다.`];
  const errors: string[] = [];
  const userFields = userFieldKeys(def);
  const singleUserFields = userFieldKeys(def, false);
  actions.forEach((raw, i) => {
    const a = raw as AutomationAction;
    const n = `작업 ${i + 1}`;
    if (!a || typeof a !== 'object' || !actionDef(a.type)) return void errors.push(`${n}: 알 수 없는 작업입니다.`);
    switch (a.type) {
      case 'notify': {
        const r = a.recipients ?? {};
        const ids = [...(r.users ?? []), ...(r.departments ?? [])];
        if (ids.some((x) => !UUID.test(String(x)))) errors.push(`${n}: 받는 사람 형식이 올바르지 않습니다.`);
        if ((r.roles ?? []).some((x) => !(ROLE_KEYS as readonly string[]).includes(x))) errors.push(`${n}: 알 수 없는 역할입니다.`);
        if ((r.fields ?? []).some((f) => !userFields.includes(f))) errors.push(`${n}: 이 트리거에 없는 사용자 항목입니다.`);
        if (!(r.users?.length || r.roles?.length || r.departments?.length || r.actor || r.fields?.length)) errors.push(`${n}: 받는 사람을 지정하세요.`);
        if ((r.users?.length ?? 0) > 50 || (r.departments?.length ?? 0) > 20) errors.push(`${n}: 받는 사람이 너무 많습니다.`);
        errors.push(...textError(n, '알림 제목', a.title, TEMPLATE_LIMITS.title, true, def), ...textError(n, '알림 내용', a.body, TEMPLATE_LIMITS.body, false, def));
        if (a.link && (typeof a.link !== 'string' || !/^\/admin(\/[^\s]*)?$/.test(a.link) || a.link.length > 300)) errors.push(`${n}: 링크는 /admin 으로 시작하는 내부 주소만 가능합니다.`);
        break;
      }
      case 'create_task': {
        if (a.projectId !== undefined && a.projectId !== null && !UUID.test(String(a.projectId))) errors.push(`${n}: 프로젝트 형식이 올바르지 않습니다.`);
        errors.push(...textError(n, '업무 제목', a.title, TEMPLATE_LIMITS.title, true, def), ...textError(n, '업무 설명', a.description, TEMPLATE_LIMITS.body, false, def));
        const as = a.assignee ?? { mode: 'none' };
        if (!['none', 'owner', 'actor', 'user', 'field'].includes(as.mode)) errors.push(`${n}: 담당자 지정 방식이 올바르지 않습니다.`);
        if (as.mode === 'user' && !UUID.test(String(as.userId ?? ''))) errors.push(`${n}: 담당자를 선택하세요.`);
        if (as.mode === 'field' && !userFields.includes(String(as.field ?? ''))) errors.push(`${n}: 담당자 항목이 이 트리거에 없습니다.`);
        if (a.dueOffsetDays !== undefined && a.dueOffsetDays !== null && (!Number.isInteger(a.dueOffsetDays) || a.dueOffsetDays < 0 || a.dueOffsetDays > 365)) errors.push(`${n}: 마감일은 0~365일 뒤로 지정하세요.`);
        if (a.priority !== undefined && !(a.priority in PRIORITY_LABELS)) errors.push(`${n}: 우선순위가 올바르지 않습니다.`);
        break;
      }
      case 'create_project':
        errors.push(...textError(n, '프로젝트 이름', a.name, TEMPLATE_LIMITS.name, true, def), ...textError(n, '프로젝트 설명', a.description, TEMPLATE_LIMITS.body, false, def));
        if (a.managerField && !singleUserFields.includes(a.managerField)) errors.push(`${n}: 관리자 항목이 이 트리거에 없습니다.`);
        break;
      case 'post_message':
        if (!UUID.test(String(a.roomId ?? ''))) errors.push(`${n}: 채널을 선택하세요.`);
        errors.push(...textError(n, '메시지', a.body, TEMPLATE_LIMITS.body, true, def));
        break;
      case 'create_event':
        errors.push(...textError(n, '일정 제목', a.title, TEMPLATE_LIMITS.title, true, def), ...textError(n, '일정 설명', a.description, TEMPLATE_LIMITS.body, false, def));
        if (!Number.isInteger(a.dayOffset) || a.dayOffset < 0 || a.dayOffset > 365) errors.push(`${n}: 일정 날짜는 0~365일 뒤로 지정하세요.`);
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(a.time ?? ''))) errors.push(`${n}: 시각은 HH:MM 형식이어야 합니다.`);
        if (!Number.isInteger(a.durationMinutes) || a.durationMinutes < 15 || a.durationMinutes > 1440) errors.push(`${n}: 일정 길이는 15분~24시간입니다.`);
        if ((a.attendeeFields ?? []).some((f) => !userFields.includes(f))) errors.push(`${n}: 참석자 항목이 이 트리거에 없습니다.`);
        if ((a.attendeeUserIds ?? []).some((x) => !UUID.test(String(x)))) errors.push(`${n}: 참석자 형식이 올바르지 않습니다.`);
        break;
      case 'add_comment':
        if (!def.entity) errors.push(`${n}: 이 트리거에는 댓글을 달 대상이 없습니다.`);
        errors.push(...textError(n, '댓글', a.body, TEMPLATE_LIMITS.body, true, def));
        break;
      case 'webhook': {
        const e = webhookUrlError(String(a.url ?? ''));
        if (e) errors.push(`${n}: ${e}`);
        break;
      }
    }
  });
  return errors;
}

export function validateTriggerConfig(triggerKey: string, cfg: unknown): string[] {
  const def = triggerDef(triggerKey);
  if (!def) return ['알 수 없는 트리거입니다.'];
  const c = (cfg ?? {}) as Record<string, unknown>;
  if (def.config === 'schedule') {
    const s = c as unknown as ScheduleConfig;
    if (s.frequency !== 'DAILY' && s.frequency !== 'WEEKLY') return ['반복 주기를 선택하세요.'];
    if (!/^([01]\d|2[0-3]):(00|15|30|45)$/.test(String(s.time ?? ''))) return ['시각은 15분 단위(HH:00·15·30·45)로 지정하세요.'];
    if (s.weekdays !== undefined && (!Array.isArray(s.weekdays) || s.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) return ['요일이 올바르지 않습니다.'];
    if (s.frequency === 'WEEKLY' && !s.weekdays?.length) return ['매주 실행할 요일을 하나 이상 선택하세요.'];
    return [];
  }
  if (def.config === 'due_soon') {
    const d = Number(c.daysBefore);
    if (!Number.isInteger(d) || d < 0 || d > 30) return ['마감 며칠 전(0~30)을 지정하세요.'];
  }
  return [];
}

export interface AutomationRuleInput {
  name: string;
  triggerType: string;
  triggerConfig?: Record<string, unknown>;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
}

export function validateRule(rule: AutomationRuleInput): string[] {
  const errors: string[] = [];
  if (!rule.name?.trim()) errors.push('규칙 이름을 입력하세요.');
  if (!triggerDef(rule.triggerType)) return [...errors, '트리거를 선택하세요.'];
  errors.push(...validateTriggerConfig(rule.triggerType, rule.triggerConfig), ...validateConditions(rule.triggerType, rule.conditions), ...validateActions(rule.triggerType, rule.actions));
  return errors;
}

/** 규칙 소유자에게 필요한 권한 (트리거 열람 + 작업별) — 중복 제거 */
export function requiredPermissionsFor(triggerKey: string, actions: { type: string }[]): PermissionKey[] {
  const def = triggerDef(triggerKey);
  const out = new Set<PermissionKey>(['automations.manage' as PermissionKey]);
  if (def) out.add(def.requiredPermission);
  for (const a of actions) for (const p of actionDef(a.type)?.permissions ?? []) out.add(p);
  return [...out];
}

// ───────────── 템플릿(프리셋) ─────────────

export interface AutomationPreset {
  key: string;
  name: string;
  description: string;
  triggerType: AutomationTriggerKey;
  triggerConfig?: Record<string, unknown>;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  /** 저장 전에 직접 골라야 하는 항목 안내 */
  hint?: string;
}

export const AUTOMATION_PRESETS: AutomationPreset[] = [
  {
    key: 'contract-project',
    name: '계약 체결 시 프로젝트 생성·담당자 알림',
    description: '계약이 진행 중으로 바뀌면 거래처 이름으로 프로젝트를 만들고 계약 담당자에게 알립니다.',
    triggerType: 'crm.contract_signed',
    conditions: [],
    actions: [
      { type: 'create_project', name: '{{clientName}} · {{title}}', description: '계약 {{number}} ({{startDate}} ~ {{endDate}}) 체결로 자동 생성된 프로젝트입니다.', managerField: 'ownerId' },
      { type: 'notify', recipients: { fields: ['ownerId'] }, title: '[계약 체결] {{clientName}} · {{title}}', body: '계약 {{number}} 이(가) 체결되어 프로젝트를 만들었습니다.', link: '/admin/projects' },
    ],
  },
  {
    key: 'inquiry-sales',
    name: '문의 접수 시 영업팀 알림',
    description: '홈페이지 문의가 접수되면 영업 담당 부서에 알립니다. 받는 부서를 골라 주세요.',
    triggerType: 'inquiry.received',
    conditions: [],
    actions: [{ type: 'notify', recipients: { roles: ['MANAGER'] }, title: '[문의 접수] {{categoryLabel}} 문의', body: '{{company}} 에서 새 문의가 접수되었습니다.', link: '/admin/cms/inquiries' }],
    hint: '받는 사람을 영업팀 부서로 바꾸세요.',
  },
  {
    key: 'task-done-requester',
    name: '업무 완료 시 요청자에게 알림',
    description: '업무가 완료로 바뀌면 업무를 만든 사람(요청자)에게 알립니다.',
    triggerType: 'task.status_changed',
    conditions: [{ field: 'toStatus', op: 'eq', value: 'DONE' }],
    actions: [{ type: 'notify', recipients: { fields: ['creatorId'] }, title: '[업무 완료] {{title}}', body: '{{actorName}} 님이 "{{title}}" 업무를 완료했습니다. ({{projectName}})' }],
  },
  {
    key: 'task-due-reminder',
    name: '마감 하루 전 담당자 알림',
    description: '완료되지 않은 업무의 마감 하루 전에 담당자에게 알립니다.',
    triggerType: 'task.due_soon',
    triggerConfig: { daysBefore: 1 },
    conditions: [],
    actions: [{ type: 'notify', recipients: { fields: ['assigneeIds'] }, title: '[마감 임박] {{title}}', body: '마감일 {{dueDate}} 까지 {{daysLeft}}일 남았습니다.' }],
  },
  {
    key: 'weekly-meeting-task',
    name: '매주 월요일 주간 회의 준비 업무 만들기',
    description: '매주 월요일 오전 9시에 내 업무로 "주간 회의 준비"를 만듭니다.',
    triggerType: 'schedule',
    triggerConfig: { frequency: 'WEEKLY', weekdays: [1], time: '09:00' },
    conditions: [],
    actions: [{ type: 'create_task', projectId: null, title: '{{date}} 주간 회의 준비', assignee: { mode: 'owner' }, dueOffsetDays: 0 }],
  },
];

// ───────────── 실행 기록 ─────────────

export type AutomationRunStatus = 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED';
export const AUTOMATION_RUN_STATUS_LABELS: Record<AutomationRunStatus, string> = { PENDING: '대기·재시도', RUNNING: '실행 중', SUCCESS: '성공', FAILED: '실패' };

export interface AutomationActionResult {
  index: number;
  type: AutomationActionType;
  status: 'SUCCESS' | 'FAILED' | 'RETRY' | 'SKIPPED';
  message?: string;
  /** 만든 대상 (업무·프로젝트 id 등) */
  ref?: string;
}

/** 규칙 요약 문구 (목록·확인용) */
export function describeTrigger(triggerKey: string, cfg?: Record<string, unknown>): string {
  const def = triggerDef(triggerKey);
  if (!def) return triggerKey;
  if (def.config === 'schedule' && cfg) {
    const s = cfg as unknown as ScheduleConfig;
    const days = (s.weekdays ?? []).map((d) => WEEKDAY_LABELS[String(d)]).join('·');
    return s.frequency === 'WEEKLY' || days ? `매주 ${days} ${s.time}` : `매일 ${s.time}`;
  }
  if (def.config === 'due_soon' && cfg) {
    const d = Number(cfg.daysBefore ?? 0);
    return d === 0 ? '업무 마감 당일' : `업무 마감 ${d}일 전`;
  }
  return def.label;
}

export function describeCondition(triggerKey: string, c: AutomationCondition): string {
  const field = triggerDef(triggerKey)?.fields.find((f) => f.key === c.field);
  if (!field) return c.field;
  const v = c.op === 'empty' || c.op === 'not_empty' ? '' : ` ${field.options?.[String(c.value)] ?? String(c.value ?? '')}`;
  return `${field.label} ${CONDITION_OP_LABELS[c.op]}${v}`.trim();
}
