import type { DbPropertyType as SharedPropType } from '@oogam/shared';

export type PropType = SharedPropType | 'FORMULA' | 'ROLLUP';
export type ViewType = 'TABLE' | 'BOARD' | 'CALENDAR' | 'LIST' | 'GALLERY' | 'TIMELINE';

export type StatusGroup = 'todo' | 'in_progress' | 'complete';
export const STATUS_GROUPS: StatusGroup[] = ['todo', 'in_progress', 'complete'];
export const STATUS_GROUP_LABELS: Record<StatusGroup, string> = { todo: '할 일', in_progress: '진행 중', complete: '완료' };
export interface SelectOption { id: string; name: string; color: string; /** 상태 속성 그룹 */ group?: StatusGroup }
export type ResultType = 'NUMBER' | 'TEXT' | 'CHECKBOX' | 'DATE';
export type RollupAggregate = 'count' | 'count_values' | 'unique' | 'sum' | 'avg' | 'min' | 'max' | 'percent_checked' | 'show_unique';
export interface PropertyConfig {
  options?: SelectOption[];
  format?: 'number' | 'integer' | 'percent' | 'currency_krw' | 'currency_usd';
  targetDatabaseId?: string;
  includeTime?: boolean;
  /** 수식 */
  expression?: string;
  /** 수식·롤업 결과 타입 (서버 계산) */
  resultType?: ResultType;
  /** 수식·롤업 오류 (참조 속성 삭제 등) */
  error?: string;
  /** 롤업 */
  relationPropertyId?: string;
  targetPropertyId?: string;
  aggregate?: RollupAggregate;
  /** 고유 ID 접두어 */
  prefix?: string;
}

export const isComputed = (p: { type: PropType }) => p.type === 'FORMULA' || p.type === 'ROLLUP';
/** 행 메타데이터에서 자동으로 채워지는 속성 (편집 불가) */
export const SYSTEM_TYPES: PropType[] = ['CREATED_TIME', 'LAST_EDITED_TIME', 'CREATED_BY', 'LAST_EDITED_BY', 'UNIQUE_ID'];
export const isSystem = (p: { type: PropType }) => SYSTEM_TYPES.includes(p.type);
/** 사용자가 값을 입력하지 않는 속성 (계산·시스템) */
export const isReadonlyProp = (p: { type: PropType }) => isComputed(p) || isSystem(p);
/** 필터·정렬·표시에 쓰는 타입 (수식·롤업은 결과 타입, 시스템 속성은 날짜·사람·숫자) */
export const effType = (p: { type: PropType; config: PropertyConfig }): PropType => {
  if (isComputed(p)) return p.config.resultType ?? 'TEXT';
  switch (p.type) {
    case 'CREATED_TIME':
    case 'LAST_EDITED_TIME': return 'DATE';
    case 'CREATED_BY':
    case 'LAST_EDITED_BY': return 'PERSON';
    case 'UNIQUE_ID': return 'NUMBER';
    default: return p.type;
  }
};

export const ROLLUP_AGGREGATE_LABELS: Record<RollupAggregate, string> = {
  count: '전체 개수', count_values: '값이 있는 개수', unique: '고유 값 개수', sum: '합계', avg: '평균',
  min: '최솟값', max: '최댓값', percent_checked: '체크 비율(%)', show_unique: '값 나열',
};

export interface DbProperty {
  id: string;
  name: string;
  type: PropType;
  config: PropertyConfig;
  position: number;
  isPrimary: boolean;
}

export interface Filter { propertyId: string; operator: string; value?: unknown }
/** AND/OR 조건 그룹 (최대 2단계 중첩) */
export interface FilterGroup { mode: 'and' | 'or'; filters: FilterNode[] }
export type FilterNode = Filter | FilterGroup;
export const isFilterGroup = (n: FilterNode): n is FilterGroup => Array.isArray((n as FilterGroup).filters);
export type RelativeDate = 'today' | 'yesterday' | 'tomorrow' | 'this_week' | 'last_week' | 'next_week' | 'this_month' | 'last_month' | 'next_month' | 'past_days' | 'next_days';
export interface RelativeValue { relative: RelativeDate; days?: number }
export const RELATIVE_DATE_LABELS: Record<RelativeDate, string> = {
  today: '오늘', yesterday: '어제', tomorrow: '내일', this_week: '이번 주', last_week: '지난 주', next_week: '다음 주',
  this_month: '이번 달', last_month: '지난 달', next_month: '다음 달', past_days: '지난 N일', next_days: '다음 N일',
};
export interface Sort { propertyId: string; direction: 'asc' | 'desc' }
export interface ViewConfig {
  filters?: FilterNode[];
  filterMode?: 'and' | 'or';
  sorts?: Sort[];
  groupBy?: string | null;
  visibleProperties?: string[];
  datePropertyId?: string | null;
  propertyWidths?: Record<string, number>;
}

export interface DbView {
  id: string;
  name: string;
  type: ViewType;
  config: ViewConfig;
  ownerId: string | null;
  personal: boolean;
  preference: ViewConfig | null;
  position: number;
}

export interface DatabaseSummary {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  workspace: { id: string; name: string };
  rowCount: number;
  propertyCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface DatabaseDetail extends Omit<DatabaseSummary, 'propertyCount'> {
  parentPageId: string | null;
  isInline: boolean;
  parentPage: { id: string; title: string; icon: string | null } | null;
  properties: DbProperty[];
  views: DbView[];
  access: { canEdit: boolean };
}

export interface DbRow {
  id: string;
  position: number;
  createdAt: string;
  updatedAt: string;
  createdById: string;
  updatedById?: string | null;
  /** 고유 ID 번호 */
  number?: number;
  /** 행 페이지(본문) — 아직 없으면 null */
  pageId?: string | null;
  cells: Record<string, unknown>;
}

export interface RowTemplate {
  id: string;
  name: string;
  icon: string | null;
  cells: Record<string, unknown>;
  content: unknown;
  isDefault: boolean;
  position: number;
}

export interface BuiltinTemplate {
  key: string;
  name: string;
  description: string;
  icon: string;
  properties: { name: string; type: PropType }[];
  views: { name: string; type: ViewType }[];
}

export interface RowsResponse {
  items: DbRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  groupBy: string | null;
  groups?: { key: string | null; count: number }[];
}

export interface ImportResult {
  imported: number;
  failedRows: number;
  createdProperties: string[];
  errors: { row: number; column?: string; message: string }[];
}

export const OPTION_COLORS: Record<string, string> = {
  gray: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200',
  brown: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200',
  yellow: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950 dark:text-yellow-200',
  green: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
};
export const OPTION_COLOR_LABELS: Record<string, string> = {
  gray: '회색', brown: '갈색', orange: '주황', yellow: '노랑', green: '초록', blue: '파랑', purple: '보라', pink: '분홍', red: '빨강',
};

export const VIEW_TYPE_LABELS: Record<ViewType, string> = {
  TABLE: '표', BOARD: '보드', CALENDAR: '캘린더', LIST: '리스트', GALLERY: '갤러리', TIMELINE: '타임라인',
};

export const NUMBER_FORMAT_LABELS: Record<NonNullable<PropertyConfig['format']>, string> = {
  number: '숫자', integer: '정수', percent: '퍼센트', currency_krw: '원화(₩)', currency_usd: '달러($)',
};

export const OPERATORS: Record<string, { value: string; label: string }[]> = (() => {
  const text = [
    { value: 'contains', label: '포함' }, { value: 'not_contains', label: '포함하지 않음' }, { value: 'equals', label: '같음' },
    { value: 'not_equals', label: '같지 않음' }, { value: 'starts_with', label: '시작 문자' },
    { value: 'is_empty', label: '비어 있음' }, { value: 'is_not_empty', label: '비어 있지 않음' },
  ];
  const empty = [{ value: 'is_empty', label: '비어 있음' }, { value: 'is_not_empty', label: '비어 있지 않음' }];
  const has = [{ value: 'contains', label: '포함' }, { value: 'not_contains', label: '포함하지 않음' }, ...empty];
  return {
    TITLE: text,
    TEXT: text,
    URL: text.filter((o) => o.value !== 'starts_with'),
    EMAIL: text,
    PHONE: text,
    NUMBER: [
      { value: 'equals', label: '=' }, { value: 'not_equals', label: '≠' }, { value: 'gt', label: '>' }, { value: 'gte', label: '≥' },
      { value: 'lt', label: '<' }, { value: 'lte', label: '≤' }, ...empty,
    ],
    SELECT: [{ value: 'equals', label: '같음' }, { value: 'not_equals', label: '같지 않음' }, ...empty],
    STATUS: [
      { value: 'equals', label: '같음' }, { value: 'not_equals', label: '같지 않음' },
      { value: 'in_group', label: '그룹에 속함' }, { value: 'not_in_group', label: '그룹에 속하지 않음' }, ...empty,
    ],
    MULTI_SELECT: has,
    PERSON: [{ value: 'contains', label: '포함' }, { value: 'not_contains', label: '포함하지 않음' }, { value: 'equals', label: '정확히' }, ...empty],
    RELATION: has,
    FILE: empty,
    CHECKBOX: [{ value: 'is_checked', label: '체크됨' }, { value: 'is_not_checked', label: '체크 안 됨' }],
    DATE: [
      { value: 'equals', label: '같은 날' }, { value: 'before', label: '이전' }, { value: 'after', label: '이후' },
      { value: 'on_or_before', label: '당일 또는 이전' }, { value: 'on_or_after', label: '당일 또는 이후' }, ...empty,
    ],
  };
})();
export const NO_VALUE_OPERATORS = ['is_empty', 'is_not_empty', 'is_checked', 'is_not_checked'];
