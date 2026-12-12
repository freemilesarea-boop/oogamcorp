export type QuestionType = 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'TEXT' | 'LONG_TEXT' | 'SCALE' | 'DATE' | 'RANKING';
export type Audience = 'ALL' | 'DEPARTMENTS' | 'USERS' | 'ANNOUNCEMENT';
export type Anonymity = 'NAMED' | 'ANONYMOUS';
export type ResultsVisibility = 'AUTHOR_ONLY' | 'AFTER_RESPONSE' | 'AFTER_CLOSE' | 'ALWAYS';
export type SurveyStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
export type EffectiveStatus = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'CLOSED';

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  SINGLE_CHOICE: '객관식(하나 선택)', MULTI_CHOICE: '객관식(여러 개 선택)', TEXT: '단답형', LONG_TEXT: '서술형', SCALE: '척도', DATE: '날짜', RANKING: '순위 정하기',
};
export const AUDIENCE_LABELS: Record<Audience, string> = { ALL: '전 직원', DEPARTMENTS: '지정 부서', USERS: '지정 사용자', ANNOUNCEMENT: '공지 열람자' };
export const ANONYMITY_LABELS: Record<Anonymity, string> = { NAMED: '실명', ANONYMOUS: '익명' };
export const RESULTS_VISIBILITY_LABELS: Record<ResultsVisibility, string> = {
  AUTHOR_ONLY: '작성자·관리자만', AFTER_RESPONSE: '응답한 사람에게 공개', AFTER_CLOSE: '마감 후 대상자에게 공개', ALWAYS: '항상 대상자에게 공개',
};
export const STATUS_LABELS: Record<EffectiveStatus, string> = { DRAFT: '작성 중', SCHEDULED: '시작 예정', OPEN: '진행 중', CLOSED: '마감' };

export interface SurveyOption { id: string; order: number; label: string }
export interface SurveyQuestion {
  id: string;
  order: number;
  type: QuestionType;
  title: string;
  description: string | null;
  required: boolean;
  scaleMin: number | null;
  scaleMax: number | null;
  scaleMinLabel: string | null;
  scaleMaxLabel: string | null;
  allowOther: boolean;
  options: SurveyOption[];
}

export interface Answer {
  questionId: string;
  optionIds: string[];
  otherText: string | null;
  text: string | null;
  number: number | null;
  date: string | null;
}

export interface SurveyListItem {
  id: string;
  kind: 'SURVEY' | 'POLL';
  title: string;
  description: string | null;
  anonymity: Anonymity;
  audience: Audience;
  status: SurveyStatus;
  effectiveStatus: EffectiveStatus;
  opensAt: string | null;
  closesAt: string | null;
  publishedAt: string | null;
  updatedAt: string;
  author: { id: string; name: string } | null;
  questionCount: number;
  responded: boolean;
  canManage: boolean;
  responseCount?: number;
}

export interface SurveyDetail {
  id: string;
  kind: 'SURVEY' | 'POLL';
  title: string;
  description: string | null;
  author: { id: string; name: string } | null;
  audience: Audience;
  audienceDepartments: { id: string; name: string }[];
  audienceUsers?: { id: string; name: string }[];
  audienceUserCount: number;
  announcementId: string | null;
  anonymity: Anonymity;
  status: SurveyStatus;
  effectiveStatus: EffectiveStatus;
  opensAt: string | null;
  closesAt: string | null;
  allowEdit: boolean;
  resultsVisibility: ResultsVisibility;
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  questions: SurveyQuestion[];
  canManage: boolean;
  inAudience: boolean;
  responded: boolean;
  canRespond: boolean;
  canEditResponse: boolean;
  myAnswers: Answer[] | null;
  resultsVisible: boolean;
  responseCount?: number;
}

export type QuestionResult =
  | { questionId: string; type: 'SINGLE_CHOICE' | 'MULTI_CHOICE'; answered: number; options: { optionId: string; label: string; count: number }[]; otherCount: number; otherTexts: string[] }
  | { questionId: string; type: 'SCALE'; answered: number; min: number; max: number; distribution: { value: number; count: number }[]; average: number | null }
  | { questionId: string; type: 'DATE'; answered: number; dates: { date: string; count: number }[] }
  | { questionId: string; type: 'RANKING'; answered: number; options: { optionId: string; label: string; averageRank: number | null; firstCount: number; score: number }[] }
  | { questionId: string; type: 'TEXT' | 'LONG_TEXT'; answered: number; texts: string[] };

export interface DepartmentRate { departmentId: string | null; name: string; audience: number; responded: number | null; rate: number | null; hidden: boolean }

export interface SurveyResults {
  surveyId: string;
  anonymity: Anonymity;
  responseCount: number;
  audienceCount: number | null;
  responseRate: number | null;
  locked: boolean;
  lockedMessage: string | null;
  questions: QuestionResult[];
  departments?: DepartmentRate[];
}

export type PollWithResults = SurveyDetail & { results: SurveyResults | null };
