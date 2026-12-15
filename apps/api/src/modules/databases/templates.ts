import type { DbPropertyType, DbViewType, Prisma } from '@prisma/client';
import { normalizeConfig } from './schema';

/**
 * 기본 제공 데이터베이스 템플릿 (새 데이터베이스를 만들 때 속성·보기·행 템플릿을 한 번에 구성).
 * 속성·보기·행 템플릿은 로컬 키로 서로를 가리키고, 생성 시 실제 ID 로 바꾼다.
 */

interface PropDef { key: string; name: string; type: DbPropertyType; config?: Record<string, unknown> }
interface ViewDef {
  name: string;
  type: DbViewType;
  groupBy?: string;
  date?: string;
  sorts?: { key: string; direction: 'asc' | 'desc' }[];
  visible?: string[];
}
interface RowTemplateDef { name: string; icon?: string; cells?: Record<string, unknown>; content?: unknown; isDefault?: boolean }
export interface BuiltinTemplate {
  key: string;
  name: string;
  description: string;
  icon: string;
  properties: PropDef[];
  views: ViewDef[];
  rowTemplates?: RowTemplateDef[];
}

export const VIEW_NAMES: Record<DbViewType, string> = {
  TABLE: '표', BOARD: '보드', CALENDAR: '캘린더', LIST: '리스트', GALLERY: '갤러리', TIMELINE: '타임라인',
};

const opt = (id: string, name: string, color: string, group?: string) => ({ id, name, color, ...(group ? { group } : {}) });
const p = (text: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : undefined });
const h2 = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
const todo = (text: string) => ({
  type: 'taskList',
  content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : undefined }] }],
});
const doc = (...content: unknown[]) => ({ type: 'doc', content: content.map((c) => JSON.parse(JSON.stringify(c))) });

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    key: 'tasks',
    name: '업무 관리',
    description: '담당자·마감일·상태로 팀 업무를 관리합니다.',
    icon: '✅',
    properties: [
      { key: 'title', name: '업무', type: 'TITLE' },
      { key: 'status', name: '상태', type: 'STATUS', config: { options: [opt('todo', '할 일', 'gray', 'todo'), opt('doing', '진행 중', 'blue', 'in_progress'), opt('review', '검토', 'purple', 'in_progress'), opt('done', '완료', 'green', 'complete')] } },
      { key: 'assignee', name: '담당자', type: 'PERSON' },
      { key: 'due', name: '마감일', type: 'DATE' },
      { key: 'priority', name: '우선순위', type: 'SELECT', config: { options: [opt('high', '높음', 'red'), opt('mid', '중간', 'yellow'), opt('low', '낮음', 'gray')] } },
      { key: 'tags', name: '태그', type: 'MULTI_SELECT', config: { options: [] } },
      { key: 'id', name: 'ID', type: 'UNIQUE_ID', config: { prefix: 'TASK' } },
    ],
    views: [
      { name: '보드', type: 'BOARD', groupBy: 'status' },
      { name: '표', type: 'TABLE', sorts: [{ key: 'due', direction: 'asc' }] },
      { name: '캘린더', type: 'CALENDAR', date: 'due' },
    ],
    rowTemplates: [
      { name: '업무', icon: '✅', isDefault: true, cells: { status: 'todo', priority: 'mid' }, content: doc(h2('배경'), p(''), h2('할 일'), todo(''), h2('완료 기준'), p('')) },
    ],
  },
  {
    key: 'meetings',
    name: '회의록',
    description: '회의 날짜·참석자와 결정 사항을 기록합니다.',
    icon: '📝',
    properties: [
      { key: 'title', name: '회의', type: 'TITLE' },
      { key: 'date', name: '회의 날짜', type: 'DATE', config: { includeTime: true } },
      { key: 'attendees', name: '참석자', type: 'PERSON' },
      { key: 'kind', name: '유형', type: 'SELECT', config: { options: [opt('regular', '정기', 'blue'), opt('project', '프로젝트', 'purple'), opt('one', '1:1', 'green'), opt('etc', '기타', 'gray')] } },
      { key: 'author', name: '작성자', type: 'CREATED_BY' },
      { key: 'created', name: '작성 일시', type: 'CREATED_TIME', config: { includeTime: true } },
    ],
    views: [
      { name: '표', type: 'TABLE', sorts: [{ key: 'date', direction: 'desc' }] },
      { name: '캘린더', type: 'CALENDAR', date: 'date' },
    ],
    rowTemplates: [
      { name: '회의록', icon: '📝', isDefault: true, cells: { kind: 'regular' }, content: doc(h2('안건'), p(''), h2('논의 내용'), p(''), h2('결정 사항'), p(''), h2('후속 할 일'), todo('')) },
    ],
  },
  {
    key: 'roadmap',
    name: '프로젝트 로드맵',
    description: '분기별 프로젝트 일정과 진행 상황을 한눈에 봅니다.',
    icon: '🗺️',
    properties: [
      { key: 'title', name: '프로젝트', type: 'TITLE' },
      { key: 'status', name: '상태', type: 'STATUS', config: { options: [opt('plan', '계획', 'gray', 'todo'), opt('doing', '진행 중', 'blue', 'in_progress'), opt('hold', '보류', 'orange', 'in_progress'), opt('done', '완료', 'green', 'complete')] } },
      { key: 'period', name: '기간', type: 'DATE' },
      { key: 'owner', name: '책임자', type: 'PERSON' },
      { key: 'quarter', name: '분기', type: 'SELECT', config: { options: [opt('q1', '1분기', 'blue'), opt('q2', '2분기', 'green'), opt('q3', '3분기', 'orange'), opt('q4', '4분기', 'purple')] } },
      { key: 'progress', name: '진행률', type: 'NUMBER', config: { format: 'percent' } },
    ],
    views: [
      { name: '타임라인', type: 'TIMELINE', date: 'period' },
      { name: '보드', type: 'BOARD', groupBy: 'status' },
      { name: '표', type: 'TABLE' },
    ],
    rowTemplates: [
      { name: '프로젝트', icon: '🚀', isDefault: true, cells: { status: 'plan' }, content: doc(h2('목표'), p(''), h2('범위'), p(''), h2('마일스톤'), todo('')) },
    ],
  },
  {
    key: 'contacts',
    name: 'CRM-lite 연락처',
    description: '고객·파트너 연락처와 영업 단계를 관리합니다.',
    icon: '📇',
    properties: [
      { key: 'title', name: '이름', type: 'TITLE' },
      { key: 'company', name: '회사', type: 'TEXT' },
      { key: 'email', name: '이메일', type: 'EMAIL' },
      { key: 'phone', name: '전화번호', type: 'PHONE' },
      { key: 'stage', name: '단계', type: 'STATUS', config: { options: [opt('lead', '잠재 고객', 'gray', 'todo'), opt('contact', '연락 중', 'blue', 'in_progress'), opt('proposal', '제안', 'purple', 'in_progress'), opt('won', '계약', 'green', 'complete'), opt('lost', '종료', 'red', 'complete')] } },
      { key: 'owner', name: '담당자', type: 'PERSON' },
      { key: 'last', name: '마지막 연락', type: 'DATE' },
    ],
    views: [
      { name: '표', type: 'TABLE' },
      { name: '단계별', type: 'BOARD', groupBy: 'stage' },
    ],
    rowTemplates: [
      { name: '연락처', icon: '👤', isDefault: true, cells: { stage: 'lead' }, content: doc(h2('메모'), p(''), h2('연락 기록'), p('')) },
    ],
  },
  {
    key: 'content',
    name: '콘텐츠 캘린더',
    description: '채널별 콘텐츠 기획·작성·발행 일정을 관리합니다.',
    icon: '🗓️',
    properties: [
      { key: 'title', name: '제목', type: 'TITLE' },
      { key: 'status', name: '상태', type: 'STATUS', config: { options: [opt('idea', '아이디어', 'gray', 'todo'), opt('writing', '작성 중', 'blue', 'in_progress'), opt('review', '검토', 'purple', 'in_progress'), opt('published', '발행됨', 'green', 'complete')] } },
      { key: 'publish', name: '발행일', type: 'DATE' },
      { key: 'channels', name: '채널', type: 'MULTI_SELECT', config: { options: [opt('blog', '블로그', 'blue'), opt('insta', '인스타그램', 'pink'), opt('youtube', '유튜브', 'red'), opt('news', '뉴스레터', 'green')] } },
      { key: 'writer', name: '작성자', type: 'PERSON' },
    ],
    views: [
      { name: '캘린더', type: 'CALENDAR', date: 'publish' },
      { name: '보드', type: 'BOARD', groupBy: 'status' },
      { name: '표', type: 'TABLE' },
    ],
    rowTemplates: [
      { name: '콘텐츠', icon: '✍️', isDefault: true, cells: { status: 'idea' }, content: doc(h2('핵심 메시지'), p(''), h2('초안'), p(''), h2('체크리스트'), todo('이미지 준비'), todo('검토 요청')) },
    ],
  },
];

export function builtinTemplate(key: string): BuiltinTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.key === key);
}

/** 목록용 요약 */
export function builtinTemplateList() {
  return BUILTIN_TEMPLATES.map((t) => ({
    key: t.key, name: t.name, description: t.description, icon: t.icon,
    properties: t.properties.map((x) => ({ name: x.name, type: x.type })),
    views: t.views.map((v) => ({ name: v.name, type: v.type })),
  }));
}

/** 템플릿으로 속성·보기·행 템플릿 생성 (데이터베이스 생성 트랜잭션 안에서). preferView 가 있으면 그 종류의 보기를 맨 앞으로 */
export async function applyBuiltinTemplate(tx: Prisma.TransactionClient, databaseId: string, t: BuiltinTemplate, userId: string, preferView?: DbViewType) {
  const ids = new Map<string, string>();
  for (const [i, def] of t.properties.entries()) {
    const config = def.type === 'TITLE' ? {} : normalizeConfig(def.type, def.config);
    const prop = await tx.databaseProperty.create({
      data: { databaseId, name: def.name, type: def.type, isPrimary: def.type === 'TITLE', position: i, config: config as Prisma.InputJsonValue },
    });
    ids.set(def.key, prop.id);
  }
  const views = preferView ? [...t.views].sort((a, b) => Number(b.type === preferView) - Number(a.type === preferView)) : t.views;
  for (const [i, v] of views.entries()) {
    const config: Record<string, unknown> = {};
    if (v.groupBy) config.groupBy = ids.get(v.groupBy);
    if (v.date) config.datePropertyId = ids.get(v.date);
    if (v.sorts) config.sorts = v.sorts.map((s) => ({ propertyId: ids.get(s.key), direction: s.direction }));
    if (v.visible) config.visibleProperties = v.visible.map((k) => ids.get(k));
    await tx.databaseView.create({ data: { databaseId, name: v.name, type: v.type, position: i, config: config as Prisma.InputJsonValue } });
  }
  for (const [i, rt] of (t.rowTemplates ?? []).entries()) {
    const cells = Object.fromEntries(Object.entries(rt.cells ?? {}).map(([k, val]) => [ids.get(k)!, val]));
    await tx.databaseTemplate.create({
      data: { databaseId, name: rt.name, icon: rt.icon, cells: cells as Prisma.InputJsonValue, content: (rt.content ?? undefined) as Prisma.InputJsonValue | undefined, isDefault: !!rt.isDefault, position: i, createdById: userId },
    });
  }
}
