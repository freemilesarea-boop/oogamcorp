'use client';
import { ChevronDown, ChevronLeft, Download, LayoutTemplate, Maximize2, MoreHorizontal, Plus, Save, Search, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useBlockViews, useDatabase, useDatabaseLifecycle, useDbMutations, useRowTemplates, useRows } from './api';
import { countFilters, prefillFromFilters, pruneFilters } from './filter-tree';
import { BoardView } from './board-view';
import { ImportDialog, ViewDialog } from './dialogs';
import { ViewControls } from './filter-sort';
import { CalendarView, GalleryView, ListView } from './other-views';
import { TimelineView } from './timeline-view';
import { PropertyDialog } from './property-dialog';
import { RowPeek } from './row-page';
import { RowTemplatesDialog } from './row-templates-dialog';
import { TableView } from './table-view';
import { VIEW_TYPE_LABELS, effType, type DbProperty, type DbView, type ViewConfig } from './types';

const merge = (v: DbView): ViewConfig => {
  const pref = v.preference ?? {};
  const clean = Object.fromEntries(Object.entries(pref).filter(([, x]) => x !== undefined && x !== null));
  return { ...v.config, ...clean };
};
const strip = (c: ViewConfig): ViewConfig => JSON.parse(JSON.stringify(c, (_k, v) => (v === null ? undefined : v)));

/** 문서 본문 인라인 블록으로 표시할 때의 설정 */
export interface EmbedOptions {
  /** 연결 보기 블록 id (블록 전용 뷰) */
  blockId: string | null;
  /** 기존 데이터베이스 연결 블록 여부 */
  linked: boolean;
}

/** 데이터베이스 전체 화면 주소 (문서 소속이면 문서 영역 안에서 연다) */
export const databaseHref = (d: { id: string; parentPageId?: string | null }) => (d.parentPageId ? `/admin/docs/db/${d.id}` : `/admin/databases/${d.id}`);

export function DatabasePage({ id, embed }: { id: string; embed?: EmbedOptions }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const db = useDatabase(id);
  const mutations = useDbMutations(id);
  const lifecycle = useDatabaseLifecycle();
  const blockViews = useBlockViews(embed?.linked ? id : null, embed?.blockId);
  const templates = useRowTemplates(id);
  const [viewId, setViewId] = useState<string | null>(embed ? null : params.get('view'));
  const [localRow, setLocalRow] = useState<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [draft, setDraft] = useState<ViewConfig>({});
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [propDialog, setPropDialog] = useState<{ open: boolean; prop: DbProperty | null }>({ open: false, prop: null });
  const [viewDialog, setViewDialog] = useState<{ open: boolean; view: DbView | null }>({ open: false, view: null });
  const [importOpen, setImportOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const openRowId = embed ? localRow : params.get('row');

  // 연결 보기 블록은 블록 전용 뷰 (없으면 데이터베이스 기본 뷰를 읽기 전용으로)
  const ownBlockViews = embed?.linked && embed.blockId && blockViews.data?.length ? blockViews.data : null;
  const views = useMemo(() => ownBlockViews ?? db.data?.views ?? [], [ownBlockViews, db.data]);
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const properties = useMemo(() => db.data?.properties ?? [], [db.data]);
  const canEdit = !!db.data?.access.canEdit;

  // 뷰 전환 시 저장된 설정(+개인 설정)으로 초안 초기화
  const baseline = useMemo(() => (view ? merge(view) : {}), [view]);
  const baselineKey = `${view?.id}:${JSON.stringify(baseline)}`;
  useEffect(() => {
    setDraft(baseline);
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 저장된 설정 내용이 바뀔 때만 초기화 (refetch 로 인한 참조 변경 무시)
  }, [baselineKey]);
  const dirty = JSON.stringify(strip(draft)) !== JSON.stringify(strip(baseline));

  const setUrl = (key: string, value: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (value) sp.set(key, value);
    else sp.delete(key);
    router.replace(`${pathname}${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  };
  const selectView = (vid: string) => {
    setViewId(vid);
    if (!embed) setUrl('view', vid);
  };

  const bulk = view && ['BOARD', 'CALENDAR', 'GALLERY', 'TIMELINE'].includes(view.type);
  const groupProp = useMemo(() => {
    if (!view) return undefined;
    const g = properties.find((p) => p.id === draft.groupBy);
    if (view.type === 'BOARD') return g && (g.type === 'SELECT' || g.type === 'STATUS') ? g : properties.find((p) => p.type === 'STATUS') ?? properties.find((p) => p.type === 'SELECT');
    return view.type === 'TABLE' ? g : undefined;
  }, [view, draft.groupBy, properties]);
  const dateProp = useMemo(
    () => properties.find((p) => p.id === draft.datePropertyId && effType(p) === 'DATE') ?? properties.find((p) => p.type === 'DATE') ?? properties.find((p) => effType(p) === 'DATE'),
    [properties, draft.datePropertyId],
  );
  const completeFilters = useMemo(() => pruneFilters(draft.filters), [draft.filters]);
  const rows = useRows(id, {
    filters: completeFilters,
    filterMode: draft.filterMode,
    sorts: draft.sorts,
    q: q.trim() || undefined,
    page: bulk ? 1 : page,
    pageSize: bulk ? 500 : embed ? 20 : 50,
  }, !!view);

  const visible = useMemo(() => {
    const vis = draft.visibleProperties;
    return vis ? properties.filter((p) => p.type === 'TITLE' || vis.includes(p.id)) : properties;
  }, [properties, draft.visibleProperties]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- setUrl 은 매 렌더 새로 만들어지지만 동작은 같다
  const openRow = useCallback((rid: string | null) => (embed ? setLocalRow(rid) : setUrl('row', rid)), [embed, params]);
  const closeRow = useCallback(() => openRow(null), [openRow]);

  if (db.isLoading) return <LoadingRows rows={embed ? 3 : 8} />;
  if (db.error) return <ErrorState error={db.error} />;
  if (!db.data || !view) return null;
  const d = db.data;
  const defaultTemplate = templates.data?.find((t) => t.isDefault);
  // 필터가 걸린 뷰에서 만든 항목은 그 뷰의 '같음' 조건 값을 미리 채워 이 뷰에 그대로 남게 한다
  const prefill = prefillFromFilters(draft.filters, draft.filterMode, properties);
  const prefillInput = Object.keys(prefill).length ? { cells: prefill } : {};
  const addRow = (templateId?: string) => mutations.createRow.mutate(templateId ? { ...prefillInput, templateId } : prefillInput, { onSuccess: (r) => openRow(r.id) });
  const isBlockView = !!ownBlockViews;
  const canManageView = (v: DbView) => v.personal || canEdit || isBlockView;

  const saveShared = () => mutations.updateView.mutate({ viewId: view.id, config: strip(draft) }, { onSuccess: () => toast.success('뷰 설정을 저장했습니다.') });
  const savePersonal = () => mutations.savePreference.mutate({ viewId: view.id, config: strip(draft) }, { onSuccess: () => toast.success('내 보기 설정으로 저장했습니다.') });
  const canSaveShared = view.personal || canEdit || isBlockView;
  const items = rows.data?.items ?? [];
  const viewProps = { properties, rows: items, canEdit, mutations, onOpenRow: openRow, newRowCells: prefill };

  const newRowButton = canEdit && (
    <div className="flex">
      <Button size="sm" className={templates.data?.length ? 'rounded-r-none' : undefined} onClick={() => addRow(defaultTemplate?.id)} loading={mutations.createRow.isPending}><Plus />새 항목</Button>
      {!!templates.data?.length && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" className="rounded-l-none border-l border-background/30 px-1.5" aria-label="템플릿으로 새 항목"><ChevronDown /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>템플릿으로 만들기</DropdownMenuLabel>
            {templates.data.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => addRow(t.id)}>{t.icon ? `${t.icon} ` : ''}{t.name}{t.isDefault && <span className="ml-auto text-xs text-muted-foreground">기본</span>}</DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => addRow()}>빈 항목</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTemplatesOpen(true)}><LayoutTemplate />템플릿 관리</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );

  return (
    <div className="min-w-0">
      {embed ? (
        <header className="mb-1 flex items-center gap-2">
          <Link href={databaseHref(d)} className="min-w-0 truncate text-lg font-semibold hover:underline" contentEditable={false}>
            {d.icon && <span className="mr-1.5">{d.icon}</span>}{d.name}
          </Link>
          {embed.linked && <span className="shrink-0 text-xs text-muted-foreground">연결된 보기</span>}
          <Link href={databaseHref(d)} className="ml-auto inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="전체 페이지로 열기">
            <Maximize2 className="size-3.5" /><span className="hidden sm:inline">전체 페이지로 열기</span>
          </Link>
        </header>
      ) : (<>
      {d.parentPage ? (
        <Link href={`/admin/docs/${d.parentPage.id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" />{d.parentPage.icon ? `${d.parentPage.icon} ` : ''}{d.parentPage.title || '제목 없음'}</Link>
      ) : (
        <Link href="/admin/databases" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" />데이터베이스</Link>
      )}
      <header className="relative mb-5 pr-10">
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger className="absolute right-0 top-0 rounded-md p-2 text-muted-foreground hover:bg-muted" aria-label="데이터베이스 메뉴"><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditingName(true)}>이름 변경</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setTemplatesOpen(true)}><LayoutTemplate />행 템플릿 관리</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-danger" onSelect={() => {
                if (!window.confirm(`"${d.name}" 데이터베이스를 삭제할까요?\n항목 ${d.rowCount.toLocaleString()}개가 함께 휴지통으로 이동합니다. 데이터베이스 목록의 휴지통에서 복원할 수 있습니다.`)) return;
                lifecycle.remove.mutate(id, {
                  onSuccess: () => {
                    toast.success('데이터베이스를 휴지통으로 옮겼습니다.', { action: { label: '되돌리기', onClick: () => lifecycle.restore.mutate(id) } });
                    router.push(d.parentPage ? `/admin/docs/${d.parentPage.id}` : '/admin/databases');
                  },
                });
              }}><Trash2 />데이터베이스 삭제</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {editingName && canEdit ? (
          <form onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
            if (name && name !== d.name) mutations.updateDatabase.mutate({ name });
            setEditingName(false);
          }}>
            <Input name="name" defaultValue={d.name} autoFocus maxLength={200} onBlur={(e) => e.currentTarget.form?.requestSubmit()} className="h-10 text-2xl font-semibold" aria-label="데이터베이스 이름" />
          </form>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">
            <button type="button" disabled={!canEdit} onClick={() => setEditingName(true)} className="rounded text-left hover:bg-muted/60 disabled:hover:bg-transparent">
              {d.icon && <span className="mr-2">{d.icon}</span>}{d.name}
            </button>
          </h1>
        )}
        {d.description && <p className="mt-1 text-sm text-muted-foreground">{d.description}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{d.workspace?.name} · {d.rowCount.toLocaleString()}개 항목{!canEdit && ' · 읽기 전용'}</p>
      </header>
      </>)}

      {/* 뷰 탭 */}
      <div className={cn('flex items-center gap-1 overflow-x-auto border-b border-border', embed ? 'mb-2' : 'mb-3')} role="group" aria-label="보기">
        {views.map((v) => (
          <div key={v.id} className={cn('group flex shrink-0 items-center border-b-2 -mb-px', v.id === view.id ? 'border-foreground' : 'border-transparent')}>
            <button type="button" aria-pressed={v.id === view.id} onClick={() => selectView(v.id)} className={cn('px-2.5 py-2 text-sm', v.id === view.id ? 'font-medium' : 'text-muted-foreground hover:text-foreground')}>
              {v.name}
              {(VIEW_TYPE_LABELS[v.type] !== v.name || v.personal) && (
                <span className="ml-1 text-xs text-muted-foreground">{VIEW_TYPE_LABELS[v.type] !== v.name ? VIEW_TYPE_LABELS[v.type] : ''}{v.personal ? `${VIEW_TYPE_LABELS[v.type] !== v.name ? ' · ' : ''}개인` : ''}</span>
              )}
            </button>
            {canManageView(v) && v.id === view.id && (
              <DropdownMenu>
                <DropdownMenuTrigger className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label={`${v.name} 뷰 메뉴`}><MoreHorizontal className="size-3.5" /></DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => setViewDialog({ open: true, view: v })}>이름 변경</DropdownMenuItem>
                  <DropdownMenuItem className="text-danger" onSelect={() => {
                    if (!window.confirm(`"${v.name}" 뷰를 삭제할까요?`)) return;
                    mutations.deleteView.mutate(v.id, { onSuccess: () => selectView(views.find((x) => x.id !== v.id)?.id ?? '') });
                  }}>뷰 삭제</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        ))}
        {(!embed?.linked || isBlockView || canEdit) && <button type="button" onClick={() => setViewDialog({ open: true, view: null })} className="ml-1 flex shrink-0 items-center gap-1 rounded px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted"><Plus className="size-4" />뷰 추가</button>}
      </div>

      {/* 도구 모음 */}
      <div className={cn('flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between', embed ? 'mb-2' : 'mb-4')}>
        <div className="flex flex-wrap items-center gap-1">
          <ViewControls properties={properties} config={draft} onChange={(c) => { setDraft(c); setPage(1); }} showGroup={view.type === 'TABLE' || view.type === 'BOARD'} />
          {(view.type === 'CALENDAR' || view.type === 'TIMELINE') && properties.filter((p) => effType(p) === 'DATE').length > 1 && (
            <select aria-label="날짜 속성" value={dateProp?.id ?? ''} onChange={(e) => setDraft({ ...draft, datePropertyId: e.target.value })} className="h-8 rounded-md border border-border bg-background px-2 text-sm">
              {properties.filter((p) => effType(p) === 'DATE').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {dirty && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Save />보기 저장</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>현재 필터·정렬·표시 설정</DropdownMenuLabel>
                {canSaveShared && <DropdownMenuItem onSelect={saveShared}>{view.personal ? '개인 뷰에 저장' : '공유 뷰에 저장 (모두에게 적용)'}</DropdownMenuItem>}
                {!view.personal && <DropdownMenuItem onSelect={savePersonal}>내 보기 설정으로 저장</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDraft(baseline)}>변경 취소</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!dirty && view.preference && !view.personal && (
            <Button size="sm" variant="ghost" onClick={() => mutations.clearPreference.mutate(view.id)}>내 설정 초기화</Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!embed && <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="제목 검색" aria-label="제목 검색" className="h-8 w-44 pl-8" />
          </div>}
          {!embed && <Button size="sm" variant="outline" asChild>
            <a href={`/api/v1/databases/${id}/export.csv?viewId=${view.id}`} download><Download />CSV</a>
          </Button>}
          {canEdit && !embed && <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload />가져오기</Button>}
          {newRowButton}
        </div>
      </div>

      {rows.isLoading ? (
        <LoadingRows rows={6} />
      ) : rows.error ? (
        <ErrorState error={rows.error} />
      ) : (
        <>
          {view.type === 'TABLE' && (
            <TableView
              {...viewProps}
              properties={visible}
              onEditProperty={(p) => setPropDialog({ open: true, prop: p })}
              onAddProperty={() => setPropDialog({ open: true, prop: null })}
              groupBy={groupProp}
              reorderable={!(draft.sorts?.length) && !completeFilters.length && !q && (rows.data?.totalPages ?? 1) === 1}
              widths={draft.propertyWidths}
            />
          )}
          {view.type === 'BOARD' && <BoardView {...viewProps} groupProp={groupProp} cardProps={visible} />}
          {view.type === 'CALENDAR' && <CalendarView {...viewProps} dateProp={dateProp} />}
          {view.type === 'TIMELINE' && <TimelineView {...viewProps} dateProp={dateProp} visible={visible} />}
          {view.type === 'LIST' && <ListView {...viewProps} visible={visible} />}
          {view.type === 'GALLERY' && <GalleryView {...viewProps} visible={visible} />}
          {items.length === 0 && view.type !== 'TABLE' && view.type !== 'BOARD' && view.type !== 'CALENDAR' && view.type !== 'TIMELINE' && (
            <EmptyState
              title={countFilters(completeFilters) || q ? '조건에 맞는 항목이 없습니다' : '아직 항목이 없습니다'}
              description={canEdit ? '새 항목을 추가하거나 CSV 를 가져오세요.' : undefined}
            />
          )}
          {!bulk && rows.data && <Pagination page={rows.data.page} totalPages={rows.data.totalPages} onChange={setPage} />}
          {bulk && rows.data && rows.data.total > rows.data.items.length && (
            <p className="mt-2 text-xs text-muted-foreground">이 보기에는 처음 {rows.data.items.length}개 항목만 표시됩니다 (전체 {rows.data.total}개). 필터로 범위를 좁히세요.</p>
          )}
        </>
      )}

      <PropertyDialog open={propDialog.open} onOpenChange={(o) => setPropDialog((s) => ({ ...s, open: o }))} databaseId={id} property={propDialog.prop} properties={properties} mutations={mutations} />
      <ViewDialog open={viewDialog.open} onOpenChange={(o) => setViewDialog((s) => ({ ...s, open: o }))} view={viewDialog.view} canEdit={canEdit} mutations={mutations} onCreated={selectView} blockId={embed?.linked && embed.blockId ? embed.blockId : undefined} properties={properties} />
      {!embed && <ImportDialog open={importOpen} onOpenChange={setImportOpen} mutations={mutations} />}
      {canEdit && <RowTemplatesDialog open={templatesOpen} onOpenChange={setTemplatesOpen} databaseId={id} properties={properties} />}
      <RowPeek databaseId={id} rowId={openRowId} onClose={closeRow} />
    </div>
  );
}
