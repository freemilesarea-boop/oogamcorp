import type { ChangeOutcome, MetricChange, MetricDirection, ReportLink, WorkReportPeriodKey } from '@oogam/shared';

export interface UserLite {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface OutcomeCounts {
  itemCount: number;
  improved: number;
  worse: number;
  same: number;
  none: number;
}

export interface WorkReportBase {
  id: string;
  period: WorkReportPeriodKey;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  status: 'DRAFT' | 'SUBMITTED';
  title: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  authorId: string;
}

export interface WorkReportListItem extends WorkReportBase {
  author: UserLite;
  summaryPreview: string;
  counts: OutcomeCounts;
  commentCount: number;
}

export interface WorkReportItem {
  id: string;
  position: number;
  title: string;
  body: string;
  metricName: string | null;
  unit: string | null;
  value: number | null;
  prevValue: number | null;
  changePct: number | null;
  direction: MetricDirection;
  links: ReportLink[];
  change: MetricChange;
}

export interface WorkReportAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
  downloadable: boolean;
  isImage: boolean;
  uploadedById: string;
  createdAt: string;
}

export interface WorkReportComment {
  id: string;
  body: string;
  createdAt: string;
  author: UserLite;
  canDelete: boolean;
}

export interface WorkReportDetail extends WorkReportBase {
  author: UserLite | null;
  summary: string;
  issues: string;
  nextPlan: string;
  links: ReportLink[];
  items: WorkReportItem[];
  counts: OutcomeCounts;
  comments: WorkReportComment[];
  attachments: WorkReportAttachment[];
  previous: { id: string; periodStart: string; periodLabel: string } | null;
  canEdit: boolean;
  canComment: boolean;
}

export type { ChangeOutcome };
