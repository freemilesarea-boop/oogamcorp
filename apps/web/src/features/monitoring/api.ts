'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, type Paginated } from '@/lib/api';

export type ErrorStatus = 'OPEN' | 'RESOLVED' | 'IGNORED';
export type ErrorSource = 'API' | 'WEB' | 'CRON';
export type Period = '24h' | '7d' | '30d' | '90d' | 'all';
export type CronHealth = 'ok' | 'failing' | 'overdue' | 'never' | 'disabled';

export const STATUS_LABELS: Record<ErrorStatus, string> = { OPEN: '열림', RESOLVED: '해결', IGNORED: '무시' };
export const STATUS_VARIANT: Record<ErrorStatus, 'danger' | 'success' | 'muted'> = { OPEN: 'danger', RESOLVED: 'success', IGNORED: 'muted' };
export const SOURCE_LABELS: Record<ErrorSource, string> = { API: '서버(API)', WEB: '화면(브라우저)', CRON: '예약 작업' };
export const PERIOD_LABELS: Record<Period, string> = { '24h': '최근 24시간', '7d': '최근 7일', '30d': '최근 30일', '90d': '최근 90일', all: '전체' };
export const CRON_LABELS: Record<CronHealth, string> = { ok: '정상', failing: '실패', overdue: '지연', never: '실행 기록 없음', disabled: '비활성' };
export const CRON_VARIANT: Record<CronHealth, 'success' | 'danger' | 'warning' | 'muted' | 'outline'> = {
  ok: 'success', failing: 'danger', overdue: 'warning', never: 'outline', disabled: 'muted',
};

export interface SlowRoute {
  route: string;
  method: string;
  count: number;
  slowCount: number;
  errorCount: number;
  avgMs: number;
  maxMs: number;
  lastSeenAt: string | null;
}

export interface Summary {
  errors24h: number;
  newGroups24h: number;
  openGroups: number;
  slowRoutes: SlowRoute[];
  cron: { total: number; ok: number; problems: number };
  dbLatencyMs: number | null;
  slowRequestMs: number;
  retention: { errorEventsDays: number; requestMetricsDays: number; cronRunsDays: number };
  generatedAt: string;
}

export interface ErrorGroupItem {
  id: string;
  source: ErrorSource;
  level: string;
  message: string;
  route: string | null;
  method: string | null;
  statusCode: number | null;
  status: ErrorStatus;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  statusChangedAt: string | null;
}

export interface ErrorEventItem {
  id: string;
  createdAt: string;
  message: string;
  stack: string | null;
  route: string | null;
  method: string | null;
  statusCode: number | null;
  requestId: string | null;
  userAgent: string | null;
  repeats: number;
  source: ErrorSource;
  user: { id: string; name: string } | null;
}

export interface ErrorGroupDetail extends ErrorGroupItem {
  statusChangedBy: { id: string; name: string } | null;
  events: ErrorEventItem[];
}

export interface CronJobStatus {
  key: string;
  label: string;
  path: string;
  schedule: string;
  intervalMinutes: number;
  enabled: boolean;
  health: CronHealth;
  lastRun: { status: 'SUCCESS' | 'FAILED'; startedAt: string; durationMs: number; error: string | null } | null;
  lastSuccessAt: string | null;
  failures24h: number;
}

export interface ErrorFilter {
  status?: ErrorStatus | '';
  source?: ErrorSource | '';
  period: Period;
  q?: string;
  page: number;
}

const REFRESH = 60_000;

export const monitoringKeys = {
  all: ['monitoring'] as const,
  summary: ['monitoring', 'summary'] as const,
  errors: (f: ErrorFilter) => ['monitoring', 'errors', f] as const,
  error: (id: string) => ['monitoring', 'error', id] as const,
  slow: (p: Period) => ['monitoring', 'slow', p] as const,
  crons: ['monitoring', 'crons'] as const,
};

export function useSummary(enabled = true) {
  return useQuery({ queryKey: monitoringKeys.summary, queryFn: () => apiGet<Summary>('/monitoring/summary'), enabled, refetchInterval: REFRESH });
}

export function useErrorGroups(f: ErrorFilter, enabled = true) {
  return useQuery({
    queryKey: monitoringKeys.errors(f),
    queryFn: () => apiGet<Paginated<ErrorGroupItem>>('/monitoring/errors', { page: f.page, pageSize: 25, status: f.status || undefined, source: f.source || undefined, period: f.period, q: f.q || undefined }),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH,
  });
}

export function useErrorGroup(id: string | null) {
  return useQuery({ queryKey: monitoringKeys.error(id ?? ''), queryFn: () => apiGet<ErrorGroupDetail>(`/monitoring/errors/${id}`), enabled: !!id });
}

export function useSlowRoutes(period: Period, enabled = true) {
  return useQuery({ queryKey: monitoringKeys.slow(period), queryFn: () => apiGet<SlowRoute[]>('/monitoring/slow-routes', { period }), enabled, refetchInterval: REFRESH });
}

export function useCrons(enabled = true) {
  return useQuery({ queryKey: monitoringKeys.crons, queryFn: () => apiGet<CronJobStatus[]>('/monitoring/crons'), enabled, refetchInterval: REFRESH });
}

export function useSetErrorStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: ErrorStatus }) => apiPatch<{ id: string; status: ErrorStatus }>(`/monitoring/errors/${id}`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: monitoringKeys.all }),
  });
}

/** 밀리초 → 읽기 쉬운 시간 */
export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}초`;
}
