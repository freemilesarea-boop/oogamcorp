'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, apiDelete, apiGet, apiPatch, apiPost, apiPut, type Paginated } from '@/lib/api';
import type { BuiltinTemplate, DatabaseDetail, DatabaseSummary, DbProperty, DbRow, DbView, ImportResult, RowTemplate, RowsResponse, ViewConfig, ViewType } from './types';

export const dbKeys = {
  list: (params: object) => ['databases', 'list', params] as const,
  detail: (id: string) => ['databases', id] as const,
  rows: (id: string, params?: object) => (params ? (['databases', id, 'rows', params] as const) : (['databases', id, 'rows'] as const)),
};

export function useDatabases(params: { q?: string; page?: number; pageSize?: number }) {
  return useQuery({
    queryKey: dbKeys.list(params),
    queryFn: () => apiGet<Paginated<DatabaseSummary>>('/databases', { ...params, sort: 'updatedAt', order: 'desc' }),
    placeholderData: keepPreviousData,
  });
}

export interface TrashedDatabase { id: string; name: string; icon: string | null; workspace: { id: string; name: string }; deletedAt: string; rowCount: number }

export function useDatabaseTrash(enabled: boolean) {
  return useQuery({ queryKey: ['databases', 'trash'], enabled, queryFn: () => apiGet<TrashedDatabase[]>('/databases/trash') });
}

export function useDatabaseLifecycle() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['databases'] });
  return {
    remove: useMutation({ mutationFn: (dbId: string) => apiDelete(`/databases/${dbId}`), onSuccess: refresh, onError: (e) => toast.error((e as Error).message) }),
    restore: useMutation({
      mutationFn: (dbId: string) => apiPost(`/databases/${dbId}/restore`, {}),
      onSuccess: () => { toast.success('데이터베이스를 복원했습니다.'); void refresh(); },
      onError: (e) => toast.error((e as Error).message),
    }),
  };
}

export function useDatabase(id: string) {
  return useQuery({ queryKey: dbKeys.detail(id), enabled: !!id, retry: (n, e) => n < 2 && (e as { status?: number }).status !== 404, queryFn: () => apiGet<DatabaseDetail>(`/databases/${id}`) });
}

export interface RowParams {
  filters?: ViewConfig['filters'];
  /** 내부 키 구분용 (같은 DB 의 여러 블록) — 요청에는 쓰지 않음 */
  scope?: string;
  filterMode?: 'and' | 'or';
  sorts?: ViewConfig['sorts'];
  groupBy?: string | null;
  q?: string;
  page?: number;
  pageSize?: number;
}

export function useRows(id: string, p: RowParams, enabled = true) {
  return useQuery({
    queryKey: dbKeys.rows(id, p),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiGet<RowsResponse>(`/databases/${id}/rows`, {
        filters: p.filters?.length ? JSON.stringify(p.filters) : undefined,
        sorts: p.sorts?.length ? JSON.stringify(p.sorts) : undefined,
        filterMode: p.filterMode,
        groupBy: p.groupBy ?? undefined,
        q: p.q,
        page: p.page,
        pageSize: p.pageSize,
      }),
  });
}

/** 관계 속성 표시용: 대상 DB 의 행(최대 500)과 제목 */
export function useRelationRows(targetId: string | undefined) {
  return useQuery({
    queryKey: ['databases', targetId, 'relation-rows'],
    enabled: !!targetId,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      const [detail, rows] = await Promise.all([
        apiGet<DatabaseDetail>(`/databases/${targetId}`),
        apiGet<RowsResponse>(`/databases/${targetId}/rows`, { pageSize: 500 }),
      ]);
      const title = detail.properties.find((p) => p.type === 'TITLE');
      return { name: detail.name, rows: rows.items.map((r) => ({ id: r.id, title: title ? String(r.cells[title.id] ?? '') : '' })) };
    },
  });
}

const onError = (e: unknown) => toast.error((e as Error).message);

export function useDbMutations(id: string) {
  const qc = useQueryClient();
  const invalidateRows = () => qc.invalidateQueries({ queryKey: dbKeys.rows(id) });
  const invalidateAll = () => Promise.all([qc.invalidateQueries({ queryKey: dbKeys.detail(id) }), invalidateRows()]);
  const restore = async (ids: string[]) => {
    try {
      const r = await apiPost<{ count: number }>(`/databases/${id}/rows/restore`, { ids });
      toast.success(`${r.count}개 행을 복원했습니다.`);
      await invalidateAll();
    } catch (e) {
      onError(e);
    }
  };

  return {
    invalidateAll,
    updateDatabase: useMutation({
      mutationFn: (body: { name?: string; description?: string | null; icon?: string | null }) => apiPatch(`/databases/${id}`, body),
      onSuccess: invalidateAll,
      onError,
    }),
    createRow: useMutation({
      mutationFn: (input: { cells?: Record<string, unknown>; templateId?: string }) => apiPost<DbRow>(`/databases/${id}/rows`, input),
      onSuccess: invalidateAll,
      onError,
    }),
    updateCells: useMutation({
      mutationFn: ({ rowId, cells }: { rowId: string; cells: Record<string, unknown> }) => apiPatch<DbRow>(`/databases/${id}/rows/${rowId}`, { cells }),
      onSuccess: invalidateRows,
      onError: (e) => {
        onError(e);
        void invalidateRows();
      },
    }),
    deleteRow: useMutation({
      mutationFn: (rowId: string) => apiDelete(`/databases/${id}/rows/${rowId}`),
      onSuccess: (_r, rowId) => {
        toast.success('행을 삭제했습니다.', { action: { label: '되돌리기', onClick: () => void restore([rowId]) } });
        void invalidateAll();
      },
      onError,
    }),
    /** 선택한 행 일괄 삭제 (최대 500개) — 토스트의 '되돌리기'로 복원 */
    deleteRows: useMutation({
      mutationFn: (ids: string[]) => apiPost<{ count: number }>(`/databases/${id}/rows/bulk-delete`, { ids }),
      onSuccess: (res, ids) => {
        toast.success(`${res.count}개 행을 삭제했습니다.`, { action: { label: '되돌리기', onClick: () => void restore(ids) } });
        void invalidateAll();
      },
      onError,
    }),
    reorderRows: useMutation({
      mutationFn: (orderedIds: string[]) => apiPost(`/databases/${id}/rows/reorder`, { orderedIds }),
      onSuccess: invalidateRows,
      onError,
    }),
    createProperty: useMutation({
      mutationFn: (body: { name: string; type: string; config?: object }) => apiPost<DbProperty>(`/databases/${id}/properties`, body),
      onSuccess: invalidateAll,
      onError,
    }),
    updateProperty: useMutation({
      mutationFn: ({ pid, ...body }: { pid: string; name?: string; type?: string; config?: object }) =>
        apiPatch<DbProperty & { converted: number; cleared: number }>(`/databases/${id}/properties/${pid}`, body),
      onSuccess: (res, vars) => {
        if (vars.type) toast.success(`타입을 변경했습니다. 변환 ${res.converted}건 · 비움 ${res.cleared}건`);
        void invalidateAll();
      },
      onError,
    }),
    deleteProperty: useMutation({
      mutationFn: (pid: string) => apiDelete(`/databases/${id}/properties/${pid}`),
      onSuccess: invalidateAll,
      onError,
    }),
    createView: useMutation({
      mutationFn: (body: { name: string; type: string; personal?: boolean; config?: ViewConfig; blockId?: string }) => apiPost<DbView>(`/databases/${id}/views`, body),
      onSuccess: () => Promise.all([invalidateAll(), qc.invalidateQueries({ queryKey: ['databases', id, 'block-views'] })]),
      onError,
    }),
    updateView: useMutation({
      mutationFn: ({ viewId, ...body }: { viewId: string; name?: string; config?: ViewConfig }) => apiPatch<DbView>(`/databases/${id}/views/${viewId}`, body),
      onSuccess: () => Promise.all([invalidateAll(), qc.invalidateQueries({ queryKey: ['databases', id, 'block-views'] })]),
      onError,
    }),
    deleteView: useMutation({
      mutationFn: (viewId: string) => apiDelete(`/databases/${id}/views/${viewId}`),
      onSuccess: () => Promise.all([invalidateAll(), qc.invalidateQueries({ queryKey: ['databases', id, 'block-views'] })]),
      onError,
    }),
    savePreference: useMutation({
      mutationFn: ({ viewId, config }: { viewId: string; config: ViewConfig }) => apiPut(`/databases/${id}/views/${viewId}/preference`, { config }),
      onSuccess: invalidateAll,
      onError,
    }),
    clearPreference: useMutation({
      mutationFn: (viewId: string) => apiDelete(`/databases/${id}/views/${viewId}/preference`),
      onSuccess: invalidateAll,
      onError,
    }),
    importCsv: useMutation({
      mutationFn: ({ file, createMissing }: { file: File; createMissing: boolean }) => {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('createMissing', String(createMissing));
        return api<ImportResult>(`/databases/${id}/import`, { method: 'POST', body: fd });
      },
      onSuccess: invalidateAll,
      onError,
    }),
  };
}

export type DbMutations = ReturnType<typeof useDbMutations>;

/** 연결 보기 블록 전용 뷰 (블록 id 별) */
export function useBlockViews(databaseId: string | null | undefined, blockId: string | null | undefined) {
  return useQuery({
    queryKey: ['databases', databaseId, 'block-views', blockId],
    enabled: !!databaseId && !!blockId,
    retry: false,
    queryFn: () => apiGet<DbView[]>(`/databases/${databaseId}/views`, { blockId: blockId ?? undefined }),
  });
}

export interface CreateDatabaseInput {
  name: string;
  workspaceId?: string;
  parentPageId?: string;
  isInline?: boolean;
  template?: string;
  viewType?: ViewType;
  icon?: string;
}
export const createDatabase = (body: CreateDatabaseInput) => apiPost<DatabaseDetail>('/databases', body);

export function useBuiltinTemplates() {
  return useQuery({ queryKey: ['databases', 'builtin-templates'], staleTime: Infinity, queryFn: () => apiGet<BuiltinTemplate[]>('/databases/builtin-templates') });
}

/** 행 템플릿 (기본값 + 본문) */
export function useRowTemplates(databaseId: string) {
  return useQuery({ queryKey: ['databases', databaseId, 'templates'], enabled: !!databaseId, queryFn: () => apiGet<RowTemplate[]>(`/databases/${databaseId}/templates`) });
}

export function useRowTemplateMutations(databaseId: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['databases', databaseId, 'templates'] });
  return {
    create: useMutation({
      mutationFn: (body: { name: string; icon?: string | null; cells?: Record<string, unknown>; content?: unknown; isDefault?: boolean }) => apiPost<RowTemplate>(`/databases/${databaseId}/templates`, body),
      onSuccess: refresh,
      onError,
    }),
    update: useMutation({
      mutationFn: ({ tid, ...body }: { tid: string; name?: string; icon?: string | null; cells?: Record<string, unknown>; content?: unknown; isDefault?: boolean }) =>
        apiPatch<RowTemplate>(`/databases/${databaseId}/templates/${tid}`, body),
      onSuccess: refresh,
      onError,
    }),
    remove: useMutation({ mutationFn: (tid: string) => apiDelete(`/databases/${databaseId}/templates/${tid}`), onSuccess: refresh, onError }),
  };
}

/** 행 단건 */
export function useRow(databaseId: string, rowId: string | null) {
  return useQuery({
    queryKey: ['databases', databaseId, 'rows', 'one', rowId],
    enabled: !!rowId,
    retry: (n, e) => n < 2 && ![403, 404].includes((e as { status?: number }).status ?? 0),
    queryFn: () => apiGet<DbRow>(`/databases/${databaseId}/rows/${rowId}`),
  });
}

/** 행 페이지(본문 문서) 확보 — 없으면 편집 권한이 있을 때 생성 */
export const ensureRowPage = (databaseId: string, rowId: string) => apiPost<{ pageId: string | null; created: boolean }>(`/databases/${databaseId}/rows/${rowId}/page`, {});

/** FILE 속성 업로드 (Files API 계약: POST /files multipart) */
export async function uploadFile(file: File, rowId: string) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('targetType', 'DATABASE_ROW');
  fd.append('targetId', rowId);
  return api<{ id: string; originalName: string; mimeType: string; size: number; url: string }>('/files', { method: 'POST', body: fd });
}
