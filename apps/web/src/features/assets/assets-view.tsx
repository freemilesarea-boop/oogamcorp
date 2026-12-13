'use client';
import { Download, Plus, Printer } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Checkbox, Switch } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { useAssetCategories, useAssets, useAssetStats, useDepreciation } from './api';
import { AssetFormDialog } from './asset-form';
import { AssetStatusBadge, ExpiryBadges, won } from './ui';
import { ASSET_STATUS_LABELS, type AssetStatus } from './types';

/** 상태별 수량 + (assets.cost) 감가상각 요약 카드 */
function SummaryCards({ onStatus, onExpiring }: { onStatus: (s: AssetStatus) => void; onExpiring: () => void }) {
  const can = useCan();
  const stats = useAssetStats();
  const dep = useDepreciation(can('assets.cost'));
  const s = stats.data;
  return (
    <div className="mb-4 grid gap-3 md:grid-cols-3">
      <Card className="p-4">
        <p className="text-xs text-muted-foreground">보유 자산 (폐기 제외)</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{s ? s.total.toLocaleString('ko-KR') : '-'}</p>
        {s && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {(['IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'LOST'] as AssetStatus[]).map((k) => (
              <button key={k} type="button" className="hover:underline" onClick={() => onStatus(k)}>{ASSET_STATUS_LABELS[k]} {s.byStatus[k]}</button>
            ))}
          </div>
        )}
      </Card>
      <Card className="p-4">
        <p className="text-xs text-muted-foreground">만료·점검 임박 (30일 이내)</p>
        <button type="button" className="mt-1 text-2xl font-semibold tabular-nums hover:underline" onClick={onExpiring}>{s ? s.expiring.toLocaleString('ko-KR') : '-'}</button>
        <p className="mt-2 text-xs text-muted-foreground">보증·라이선스 만료 30일 이내, 점검 예정(지난 것 포함)</p>
      </Card>
      {can('assets.cost') && (
        <Card className="p-4" data-testid="depreciation-card">
          <p className="text-xs text-muted-foreground">감가상각 (정액법, {dep.data?.asOf ?? '오늘'} 기준)</p>
          <p className="mt-1 text-sm">총 구입가 <span className="font-semibold tabular-nums">{won(dep.data?.totalCost)}</span></p>
          <p className="text-sm">장부가액 <span className="font-semibold tabular-nums">{won(dep.data?.bookValue)}</span></p>
          {dep.data && dep.data.byCategory.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
              {dep.data.byCategory.slice(0, 6).map((g) => (
                <li key={g.categoryId} className="flex justify-between gap-2"><span className="truncate">{g.categoryName} ({g.count})</span><span className="tabular-nums">{won(g.bookValue)} / {won(g.totalCost)}</span></li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

/** 자산 목록: 검색·상태·분류·사용자·위치·만료 임박 필터, 선택 항목 라벨 인쇄, CSV·엑셀 */
export function AssetsView() {
  const can = useCan();
  const router = useRouter();
  const { data: categories = [] } = useAssetCategories();
  const [filters, setFilters] = useState({ q: '', status: '', categoryId: '', location: '' });
  const [assigneeId, setAssigneeId] = useState<string[]>([]);
  const [expiring, setExpiring] = useState(false);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const query = {
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    ...(assigneeId[0] ? { assigneeId: assigneeId[0] } : {}),
    ...(expiring ? { expiring: 'true' } : {}),
  } as Record<string, string>;
  const { data, isLoading, error } = useAssets({ ...query, page, pageSize: 20 });
  const set = (k: keyof typeof filters, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };
  const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const allOnPage = !!data?.items.length && data.items.every((a) => selected.has(a.id));

  return (
    <>
      <SummaryCards onStatus={(st) => set('status', st)} onExpiring={() => { setExpiring(true); setPage(1); }} />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Input aria-label="자산 검색" placeholder="자산 번호·이름·시리얼 검색" value={filters.q} onChange={(e) => set('q', e.target.value)} className="w-full sm:w-60" />
        <NativeSelect aria-label="상태" value={filters.status} onChange={(e) => set('status', e.target.value)} className="w-28">
          <option value="">전체 상태</option>
          {(Object.keys(ASSET_STATUS_LABELS) as AssetStatus[]).map((k) => <option key={k} value={k}>{ASSET_STATUS_LABELS[k]}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="분류" value={filters.categoryId} onChange={(e) => set('categoryId', e.target.value)} className="w-32">
          <option value="">전체 분류</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </NativeSelect>
        <div className="w-40"><UserPicker value={assigneeId} onChange={(v) => { setAssigneeId(v); setPage(1); }} multiple={false} placeholder="사용자" /></div>
        <Input aria-label="위치" placeholder="위치" value={filters.location} onChange={(e) => set('location', e.target.value)} className="w-32" />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch checked={expiring} onCheckedChange={(v) => { setExpiring(v); setPage(1); }} aria-label="만료 임박만" /> 만료 임박만
        </label>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="outline" disabled={!selected.size} onClick={() => router.push(`/admin/assets/labels?ids=${[...selected].join(',')}`)}>
            <Printer /> 라벨 인쇄{selected.size ? ` (${selected.size})` : ''}
          </Button>
          <Button variant="outline" asChild><a href={`/api/v1/assets/export${qs({ ...query, format: 'csv' })}`} download><Download /> CSV</a></Button>
          <Button variant="outline" asChild><a href={`/api/v1/assets/export${qs({ ...query, format: 'xlsx' })}`} download><Download /> 엑셀</a></Button>
          {can('assets.manage') && <Button onClick={() => setCreating(true)}><Plus /> 자산 등록</Button>}
        </div>
      </div>

      {error ? <ErrorState error={error} /> : isLoading || !data ? <LoadingRows /> : data.items.length === 0 ? (
        <EmptyState
          title="자산이 없습니다"
          description={categories.length ? '노트북·모니터·매장 플레이어·소프트웨어 라이선스 등 회사 자산을 등록하세요.' : '먼저 자산 분류(예: 노트북 NB)를 만드세요.'}
          action={can('assets.manage') ? (
            categories.length ? <Button onClick={() => setCreating(true)}><Plus /> 자산 등록</Button> : <Button asChild><Link href="/admin/assets/categories">분류 만들기</Link></Button>
          ) : undefined}
        />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{data.total.toLocaleString('ko-KR')}개</p>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH className="w-8"><Checkbox aria-label="이 페이지 전체 선택" checked={allOnPage} onCheckedChange={(v) => data.items.forEach((a) => toggle(a.id, v === true))} /></TH>
                  <TH>자산</TH><TH>분류</TH><TH>상태</TH><TH>사용자</TH><TH>위치</TH><TH>보증 만료</TH>
                  {can('assets.cost') && <TH className="text-right">장부가액</TH>}
                </TR>
              </THead>
              <TBody>
                {data.items.map((a) => (
                  <TR key={a.id} className="cursor-pointer" onClick={() => router.push(`/admin/assets/${a.id}`)}>
                    <TD onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`${a.tag} 선택`} checked={selected.has(a.id)} onCheckedChange={(v) => toggle(a.id, v === true)} /></TD>
                    <TD className="max-w-72">
                      <Link href={`/admin/assets/${a.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{a.name}</Link>
                      <p className="truncate text-xs text-muted-foreground">{[a.tag, a.serialNumber ? `S/N ${a.serialNumber}` : null, a.model].filter(Boolean).join(' · ')}</p>
                    </TD>
                    <TD className="text-sm">{a.category.name}</TD>
                    <TD><div className="flex flex-wrap gap-1"><AssetStatusBadge status={a.status} /><ExpiryBadges asset={a} /></div></TD>
                    <TD className="text-sm">{a.assignee?.name ?? '-'}</TD>
                    <TD className="max-w-40 truncate text-xs text-muted-foreground">{a.client ? `${a.client.name}${a.location ? ` · ${a.location}` : ''}` : a.location ?? '-'}</TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{a.warrantyEndDate ?? a.licenseExpiryDate ?? '-'}</TD>
                    {can('assets.cost') && <TD className="text-right tabular-nums text-sm">{won(a.bookValue)}</TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="space-y-2 md:hidden">
            {data.items.map((a) => (
              <li key={a.id} className="flex gap-2 rounded-lg border border-border p-3">
                <Checkbox aria-label={`${a.tag} 선택`} checked={selected.has(a.id)} onCheckedChange={(v) => toggle(a.id, v === true)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/admin/assets/${a.id}`} className="font-medium hover:underline">{a.name}</Link>
                    <AssetStatusBadge status={a.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{[a.tag, a.category.name, a.assignee?.name, a.location].filter(Boolean).join(' · ')}</p>
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={data.page} totalPages={data.totalPages} onChange={setPage} />
        </>
      )}
      <AssetFormDialog open={creating} onOpenChange={setCreating} onSaved={(a) => router.push(`/admin/assets/${a.id}`)} />
    </>
  );
}
