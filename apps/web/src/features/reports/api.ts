'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, type Paginated } from '@/lib/api';

export type ReportSeverity = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
export const SEVERITIES: ReportSeverity[] = ['ERROR', 'WARNING', 'SUCCESS', 'INFO'];
export const SEVERITY_LABELS: Record<ReportSeverity, string> = { INFO: '정보', SUCCESS: '정상', WARNING: '주의', ERROR: '오류' };
export const SEVERITY_VARIANT: Record<ReportSeverity, 'muted' | 'success' | 'warning' | 'danger'> = { INFO: 'muted', SUCCESS: 'success', WARNING: 'warning', ERROR: 'danger' };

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
}
export interface ReportDetail extends ReportItem {
  token: { id: string; name: string; prefix: string } | null;
}
export interface ReportSource { source: string; count: number; latestAt: string | null }
export interface ReportFilter { source?: string; severity?: string; q?: string; page: number }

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
  tokens: ['integrations', 'tokens'] as const,
};

export function useReports(f: ReportFilter, enabled = true) {
  return useQuery({
    queryKey: reportKeys.list(f),
    queryFn: () => apiGet<Paginated<ReportItem>>('/reports', { page: f.page, pageSize: 30, source: f.source || undefined, severity: f.severity || undefined, q: f.q || undefined }),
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
