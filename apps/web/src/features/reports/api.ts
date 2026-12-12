'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPatch, apiPost, type Paginated } from '@/lib/api';

export type ReportSeverity = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
export const SEVERITIES: ReportSeverity[] = ['ERROR', 'WARNING', 'SUCCESS', 'INFO'];
export const SEVERITY_LABELS: Record<ReportSeverity, string> = { INFO: '정보', SUCCESS: '정상', WARNING: '주의', ERROR: '오류' };
export const SEVERITY_VARIANT: Record<ReportSeverity, 'muted' | 'success' | 'warning' | 'danger'> = { INFO: 'muted', SUCCESS: 'success', WARNING: 'warning', ERROR: 'danger' };

export type ReportStatus = 'NEW' | 'ACKNOWLEDGED' | 'IN_PROGRESS' | 'RESOLVED' | 'IGNORED';
export const STATUSES: ReportStatus[] = ['NEW', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'IGNORED'];
export const OPEN_STATUSES: ReportStatus[] = ['NEW', 'ACKNOWLEDGED', 'IN_PROGRESS'];
export const STATUS_LABELS: Record<ReportStatus, string> = { NEW: '신규', ACKNOWLEDGED: '확인함', IN_PROGRESS: '처리 중', RESOLVED: '해결', IGNORED: '무시' };
export const STATUS_VARIANT: Record<ReportStatus, 'info' | 'warning' | 'outline' | 'success' | 'muted'> = {
  NEW: 'info', ACKNOWLEDGED: 'outline', IN_PROGRESS: 'warning', RESOLVED: 'success', IGNORED: 'muted',
};

export interface ReportItem {
  id: string;
  source: string;
  kind: string | null;
  severity: ReportSeverity;
  title: string;
  /** 목록에서는 앞 500자만 */
  body: string;
  bodyLength: number;
  link: string | null;
  dedupeKey: string | null;
  occurredAt: string;
  createdAt: string;
  tokenId: string | null;
  status: ReportStatus;
  assigneeId: string | null;
  assignee: { id: string; name: string } | null;
  resolvedAt: string | null;
  resolvedById: string | null;
  statusChangedAt: string | null;
}
export interface ReportDetail extends ReportItem {
  token: { id: string; name: string; prefix: string } | null;
}
export interface ReportSource { source: string; count: number; latestAt: string | null }
export type QuickFilter = 'all' | 'open' | 'mine' | 'unassigned';
export interface ReportFilter {
  source?: string;
  severity?: string;
  q?: string;
  status?: string;
  quick?: QuickFilter;
  group?: string;
  page: number;
}

export interface ReportNote {
  id: string;
  reportId: string;
  authorId: string | null;
  author: { id: string; name: string } | null;
  kind: 'NOTE' | 'STATUS' | 'ASSIGN' | 'TASK';
  body: string;
  meta: { link?: string; taskId?: string; auto?: boolean } | null;
  createdAt: string;
}
export interface ReportGroup {
  key: string;
  source: string;
  kind: string | null;
  pattern: string;
  title: string;
  latestId: string;
  count: number;
  openCount: number;
  firstAt: string;
  lastAt: string;
  maxSeverity: ReportSeverity;
}
export interface ReportStats {
  days: number;
  from: string;
  to: string;
  total: number;
  open: number;
  resolvedCount: number;
  mttrHours: number | null;
  bySeverity: Record<ReportSeverity, number>;
  daily: ({ date: string; total: number } & Record<ReportSeverity, number>)[];
  byKind: { kind: string | null; count: number; open: number }[];
}
export interface ReportAssignee { id: string; name: string; email: string }
export interface ReportUpdate { status?: ReportStatus; assigneeId?: string | null }

export interface IntegrationToken {
  id: string;
  name: string;
  prefix: string;
  defaultSource: string | null;
  createdById: string;
  createdByName: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  reportCount: number;
}

export const reportKeys = {
  all: ['reports'] as const,
  list: (f: ReportFilter) => ['reports', 'list', f] as const,
  sources: ['reports', 'sources'] as const,
  detail: (id: string) => ['reports', 'detail', id] as const,
  notes: (id: string) => ['reports', 'notes', id] as const,
  groups: (days: number) => ['reports', 'groups', days] as const,
  stats: (days: number) => ['reports', 'stats', days] as const,
  assignees: ['reports', 'assignees'] as const,
  tokens: ['integrations', 'tokens'] as const,
};

export function useReports(f: ReportFilter, enabled = true) {
  return useQuery({
    queryKey: reportKeys.list(f),
    queryFn: () => apiGet<Paginated<ReportItem>>('/reports', {
      page: f.page,
      pageSize: 30,
      source: f.source || undefined,
      severity: f.severity || undefined,
      q: f.q || undefined,
      status: f.status || undefined,
      open: f.quick === 'open' ? 'true' : undefined,
      assignee: f.quick === 'mine' ? 'me' : f.quick === 'unassigned' ? 'unassigned' : undefined,
      group: f.group || undefined,
    }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useReportSources(enabled = true) {
  return useQuery({ queryKey: reportKeys.sources, queryFn: () => apiGet<ReportSource[]>('/reports/sources'), enabled });
}

export function useReport(id: string | null) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: reportKeys.detail(id ?? ''),
    queryFn: async () => {
      const r = await apiGet<ReportDetail>(`/reports/${id}`);
      // 상세를 열면 서버가 해당 알림을 읽음 처리한다
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      return r;
    },
    enabled: !!id,
  });
}

export function useDeleteReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/reports/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.all }),
  });
}

export function useIntegrationTokens(enabled = true) {
  return useQuery({ queryKey: reportKeys.tokens, queryFn: () => apiGet<IntegrationToken[]>('/integrations/tokens'), enabled });
}

export function useCreateToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; defaultSource?: string }) => apiPost<IntegrationToken & { token: string }>('/integrations/tokens', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.tokens }),
  });
}

export function useRevokeToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/integrations/tokens/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.tokens }),
  });
}

// ───────────── 9단계: 처리 흐름 ─────────────

export function useReportNotes(id: string | null) {
  return useQuery({ queryKey: reportKeys.notes(id ?? ''), queryFn: () => apiGet<ReportNote[]>(`/reports/${id}/notes`), enabled: !!id });
}

export function useAddReportNote(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => apiPost<ReportNote>(`/reports/${id}/notes`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.notes(id) }),
  });
}

export function useUpdateReport(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReportUpdate) => apiPatch(`/reports/${id}`, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.all }),
  });
}

export function useBulkUpdateReports() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReportUpdate & { ids?: string[]; groupKey?: string }) =>
      apiPost<{ matched: number; statusChanged: number; assigneeChanged: number }>('/reports/bulk', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.all }),
  });
}

export function useReportGroups(days: number, enabled = true) {
  return useQuery({
    queryKey: reportKeys.groups(days),
    queryFn: () => apiGet<{ days: number; truncated: boolean; groups: ReportGroup[] }>('/reports/groups', { days }),
    enabled,
  });
}

export function useReportStats(days: number, enabled = true) {
  return useQuery({ queryKey: reportKeys.stats(days), queryFn: () => apiGet<ReportStats>('/reports/stats', { days }), enabled });
}

export function useReportAssignees(enabled = true) {
  return useQuery({ queryKey: reportKeys.assignees, queryFn: () => apiGet<ReportAssignee[]>('/reports/assignees'), enabled, staleTime: 60_000 });
}

export function useCreateTaskFromReport(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { projectId?: string; title?: string; assigneeIds?: string[]; dueDate?: string }) =>
      apiPost<{ task: { id: string; title: string; projectId: string | null; link: string } }>(`/reports/${id}/task`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: reportKeys.notes(id) });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}
