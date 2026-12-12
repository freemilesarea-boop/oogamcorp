import type { ApprovalStatus, ApprovalType } from '@oogam/shared';

export interface UserLite { id: string; name: string; email: string; avatarUrl: string | null }
export type StepStatus = 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED' | 'SKIPPED';
export type ActionType = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'RESUBMIT' | 'CANCEL' | 'COMMENT';
export type Box = 'todo' | 'mine' | 'done' | 'all';

export interface ApprovalListItem {
  id: string;
  number: string;
  type: ApprovalType;
  title: string;
  status: ApprovalStatus;
  amount: string | null;
  requester: UserLite | null;
  currentApprover: UserLite | null;
  stepCount: number;
  steps: { order: number; status: StepStatus; approver: UserLite }[];
  isMyTurn: boolean;
  submittedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalDetail {
  id: string;
  number: string;
  type: ApprovalType;
  title: string;
  content: string;
  status: ApprovalStatus;
  version: number;
  amount: string | null;
  requester: UserLite | null;
  currentStepOrder: number | null;
  submittedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  projectId: string | null;
  budgetId: string | null;
  transactionId: string | null;
  project: { id: string; key: string; name: string } | null;
  budget: { id: string; name: string; fiscalYear: number; status: string; plannedAmount: string; approvedAmount: string } | null;
  transaction: { id: string; txDate: string; type: string; description: string; counterparty: string | null; totalAmount: string; status: string } | null;
  template?: { id: string; name: string } | null;
  rule?: { id: string; name: string; locked: boolean } | null;
  /** 적용된 전결 규정 요약 (상신 당시 기준, 예: '전결 규정 「…」 — 최종 결재자: 부서장(홍길동) 전결') */
  ruleSummary?: string | null;
  steps: { id: string; order: number; status: StepStatus; actedAt: string | null; approver: UserLite }[];
  actions: { id: string; action: ActionType; comment: string | null; stepId: string | null; createdAt: string; actor: UserLite | null }[];
  attachments: { id: string; originalName: string; mimeType: string; size: number; uploadedById: string; createdAt: string }[];
  can: { approve: boolean; edit: boolean; submit: boolean; cancel: boolean; delete: boolean };
}

export const STEP_STATUS_LABELS: Record<StepStatus, string> = {
  WAITING: '대기', PENDING: '결재 중', APPROVED: '승인', REJECTED: '반려', CHANGES_REQUESTED: '보완 요청', SKIPPED: '생략',
};
export const ACTION_LABELS: Record<ActionType, string> = {
  SUBMIT: '상신', APPROVE: '승인', REJECT: '반려', REQUEST_CHANGES: '보완 요청', RESUBMIT: '재상신', CANCEL: '취소', COMMENT: '의견',
};

// ───────────── 7단계: 결재 양식 · 전결 규정 ─────────────

export interface ApprovalTemplate {
  id: string;
  name: string;
  type: ApprovalType;
  description: string | null;
  titleTemplate: string | null;
  bodyTemplate: string;
  amountRequired: boolean;
  defaultApproverIds: string[];
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type RuleStepKind = 'USER' | 'ROLE' | 'DEPT_HEAD';
export interface RuleStepInput { kind: RuleStepKind; userId?: string; roleKey?: string }

export interface ApprovalRule {
  id: string;
  name: string;
  description: string | null;
  type: ApprovalType;
  minAmount: string | null;
  maxAmount: string | null;
  departmentId: string | null;
  department: { id: string; name: string } | null;
  steps: { kind: RuleStepKind; userId: string | null; roleKey: string | null; user: UserLite | null; roleName: string | null }[];
  /** STEPS: 결재선 직접 지정 / DELEGATION: 전결권자 지정(부서장 계통 자동 구성) */
  mode?: 'STEPS' | 'DELEGATION';
  finalApprover?: { kind: RuleStepKind; userId: string | null; roleKey: string | null; user: UserLite | null; roleName: string | null } | null;
  locked: boolean;
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RuleMatch {
  rule: { id: string; name: string; description: string | null; locked: boolean; mode?: 'STEPS' | 'DELEGATION' } | null;
  approverIds: string[];
  summary?: string | null;
  escalated?: boolean;
  steps: { kind: RuleStepKind; userId?: string; roleKey?: string; approverId: string | null; skipped?: 'requester' | 'duplicate' | 'unresolved'; approver: UserLite | null }[];
}

export interface ApprovalSummary {
  todo: number;
  minePending: number;
  changesRequested: number;
  drafts: number;
  /** 근태 승인 대기 (근태 모듈 미사용·권한 없음이면 null) */
  attendance: { leave: number; corrections: number; total: number } | null;
}

export const RULE_STEP_KIND_LABELS: Record<RuleStepKind, string> = { USER: '특정 사용자', ROLE: '역할', DEPT_HEAD: '요청자 부서장' };
