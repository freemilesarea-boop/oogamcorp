'use client';
import type { PayItem } from './format';

export type PayrollRunStatus = 'DRAFT' | 'PUBLISHED';
export type ChecklistKind = 'ONBOARDING' | 'OFFBOARDING';
export type AssigneeRole = 'EMPLOYEE' | 'MANAGER' | 'HR';
export type CertificateType = 'EMPLOYMENT' | 'CAREER';

export const KIND_LABELS: Record<ChecklistKind, string> = { ONBOARDING: '입사', OFFBOARDING: '퇴사' };
export const ASSIGNEE_LABELS: Record<AssigneeRole, string> = { EMPLOYEE: '대상 직원', MANAGER: '부서장', HR: '인사 담당(시작한 사람)' };
export const CERT_LABELS: Record<CertificateType, string> = { EMPLOYMENT: '재직증명서', CAREER: '경력증명서' };

export interface PayrollRun {
  id: string;
  month: string;
  payDate: string;
  status: PayrollRunStatus;
  publishedAt: string | null;
  createdAt: string;
  payslipCount: number;
  viewedCount: number;
  grossTotal: string;
  netTotal: string;
}

export interface PayslipRow {
  id: string;
  runId: string;
  userId: string;
  name: string;
  email: string | null;
  department: string | null;
  title: string | null;
  employeeNumber: string | null;
  items: PayItem[];
  grossPay: string;
  totalDeduction: string;
  netPay: string;
  workDays: number | null;
  workMinutes: number | null;
  overtimeMinutes: number | null;
  nightMinutes: number | null;
  holidayMinutes: number | null;
  memo: string | null;
  viewedAt: string | null;
}

export interface PayrollRunDetail extends Omit<PayrollRun, 'payslipCount' | 'viewedCount' | 'grossTotal' | 'netTotal'> {
  payslips: PayslipRow[];
  totals: { grossPay: string; totalDeduction: string; netPay: string };
}

export interface MyPayslipItem {
  id: string;
  month: string;
  payDate: string;
  publishedAt: string | null;
  grossPay: string;
  totalDeduction: string;
  netPay: string;
  viewedAt: string | null;
}

export interface MyPayslipDetail extends PayslipRow {
  month: string;
  payDate: string;
  publishedAt: string | null;
  company: { name: string; legalName: string | null; representative: string; businessNumber: string | null; address: string | null };
}

export interface DeductionSuggestion { base: string; items: PayItem[]; total: string; note: string }

export interface TemplateItem { title: string; assigneeRole?: AssigneeRole; dueOffsetDays: number }
export interface ChecklistTemplate { id: string; kind: ChecklistKind; name: string; items: TemplateItem[]; isActive: boolean; createdAt: string }

export interface ChecklistSummary {
  id: string;
  kind: ChecklistKind;
  startDate: string;
  completedAt: string | null;
  templateName: string | null;
  subject: { id: string; name: string; department: string | null };
  total: number;
  done: number;
}

export interface ChecklistDetail extends ChecklistSummary {
  createdAt: string;
  items: {
    id: string;
    title: string;
    dueDate: string | null;
    doneAt: string | null;
    order: number;
    assignee: { id: string; name: string } | null;
    doneBy: { id: string; name: string } | null;
    canToggle: boolean;
  }[];
}

export interface MyChecklistItem {
  id: string;
  title: string;
  dueDate: string | null;
  checklist: { id: string; kind: ChecklistKind; startDate: string; subject: { id: string; name: string } };
}

export interface CertificateSnapshot {
  name: string;
  employeeNumber: string | null;
  department: string | null;
  title: string | null;
  hireDate: string | null;
  endDate: string | null;
  duties: string | null;
  organizationName: string;
  legalName: string | null;
  representative: string;
  businessNumber: string | null;
  address: string | null;
  phone: string | null;
}

export interface Certificate {
  id: string;
  userId: string;
  type: CertificateType;
  typeLabel: string;
  purpose: string;
  number: string;
  issuedAt: string;
  issuedById: string;
  snapshot: CertificateSnapshot;
}

export const hrKeys = {
  runs: ['hr', 'payroll', 'runs'] as const,
  run: (id: string) => ['hr', 'payroll', 'runs', id] as const,
  myPayslips: ['hr', 'me', 'payslips'] as const,
  myPayslip: (id: string) => ['hr', 'me', 'payslips', id] as const,
  templates: ['hr', 'checklists', 'templates'] as const,
  checklists: (status: string) => ['hr', 'checklists', 'list', status] as const,
  checklist: (id: string) => ['hr', 'checklists', 'detail', id] as const,
  myItems: ['hr', 'me', 'checklist-items'] as const,
  myChecklists: ['hr', 'me', 'checklists'] as const,
  myCertificates: ['hr', 'me', 'certificates'] as const,
  certificate: (id: string) => ['hr', 'certificates', id] as const,
};
