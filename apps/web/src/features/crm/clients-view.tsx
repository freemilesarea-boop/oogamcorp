'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Switch } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiPost, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDate } from '@/lib/utils';
import { crmKeys, useClients, useClientTags } from './api';
import { ClientFormDialog } from './client-form';
import { ClientKindBadge, ClientStatusBadge } from './ui';
import { CLIENT_KIND_LABELS, CLIENT_STATUS_LABELS, type ClientKind, type ClientStatus } from './types';

/** 거래처 목록: 검색·종류·상태·담당자·태그 필터, 작은 화면에서는 카드 */
export function ClientsView() {
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const [filters, setFilters] = useState({ q: '', kind: '', status: '', tag: '' });
  const [ownerId, setOwnerId] = useState<string[]>([]);
  const [deleted, setDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { data: tags = [] } = useClientTags();

  const query = {
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    ...(ownerId[0] ? { ownerId: ownerId[0] } : {}),
    ...(deleted ? { deleted: 'true' } : {}),
  } as Record<string, string>;
  const { data, isLoading, error } = useClients({ ...query, page, pageSize: 20 });
  const set = (k: keyof typeof filters, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };

  const restore = useMutation({
    mutationFn: (id: string) => apiPost(`/crm/clients/${id}/restore`),
    onSuccess: () => { toast.success('거래처를 복원했습니다.'); qc.invalidateQueries({ queryKey: crmKeys.all }); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Input aria-label="거래처 검색" placeholder="이름·대표자·사업자번호·연락처 검색" value={filters.q} onChange={(e) => set('q', e.target.value)} className="w-full sm:w-64" />
        <NativeSelect aria-label="종류" value={filters.kind} onChange={(e) => set('kind', e.target.value)} className="w-28">
          <option value="">전체 종류</option>
          {(Object.keys(CLIENT_KIND_LABELS) as ClientKind[]).map((k) => <option key={k} value={k}>{CLIENT_KIND_LABELS[k]}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="상태" value={filters.status} onChange={(e) => set('status', e.target.value)} className="w-28">
          <option value="">전체 상태</option>
          {(Object.keys(CLIENT_STATUS_LABELS) as ClientStatus[]).map((k) => <option key={k} value={k}>{CLIENT_STATUS_LABELS[k]}</option>)}
        </NativeSelect>
        {tags.length > 0 && (
          <NativeSelect aria-label="태그" value={filters.tag} onChange={(e) => set('tag', e.target.value)} className="w-32">
            <option value="">전체 태그</option>
            {tags.map((t) => <option key={t.tag} value={t.tag}>#{t.tag} ({t.count})</option>)}
          </NativeSelect>
        )}
        <div className="w-40"><UserPicker value={ownerId} onChange={(v) => { setOwnerId(v); setPage(1); }} multiple={false} placeholder="담당자" /></div>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch checked={deleted} onCheckedChange={(v) => { setDeleted(v); setPage(1); }} aria-label="삭제된 항목 보기" /> 삭제된 항목 보기
        </label>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" asChild>
            <a href={`/api/v1/crm/clients/export${qs(query)}`} download><Download /> CSV</a>
          </Button>
          {can('crm.write') && <Button onClick={() => setCreating(true)}><Plus /> 거래처 등록</Button>}
        </div>
      </div>

      {error ? <ErrorState error={error} /> : isLoading || !data ? <LoadingRows /> : data.items.length === 0 ? (
        <EmptyState
          title={deleted ? '삭제된 거래처가 없습니다' : '거래처가 없습니다'}
          description={deleted ? undefined : '매장·가맹본사·파트너 등 거래처를 등록해 연락처·응대 기록·계약을 한곳에서 관리하세요.'}
          action={!deleted && can('crm.write') ? <Button onClick={() => setCreating(true)}><Plus /> 거래처 등록</Button> : undefined}
        />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{data.total.toLocaleString('ko-KR')}곳</p>
          {/* 넓은 화면: 표 */}
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR><TH>거래처</TH><TH>종류</TH><TH>상태</TH><TH>연락처</TH><TH>담당자</TH><TH className="text-right">계약</TH><TH>{deleted ? '삭제일' : '수정일'}</TH>{deleted && <TH />}</TR>
              </THead>
              <TBody>
                {data.items.map((c) => (
                  <TR key={c.id} className={deleted ? '' : 'cursor-pointer'} onClick={() => !deleted && router.push(`/admin/crm/${c.id}`)}>
                    <TD className="max-w-72">
                      {deleted ? <span className="font-medium">{c.name}</span> : (
                        <Link href={`/admin/crm/${c.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link>
                      )}
                      <p className="truncate text-xs text-muted-foreground">
                        {[c.parent ? `↳ ${c.parent.name}` : null, c.businessNumberDisplay, c.tags.length ? c.tags.map((t) => `#${t}`).join(' ') : null].filter(Boolean).join(' · ') || '-'}
                      </p>
                    </TD>
                    <TD><ClientKindBadge kind={c.kind} /></TD>
                    <TD><ClientStatusBadge status={c.status} /></TD>
                    <TD className="text-xs text-muted-foreground">{c.phone ?? c.email ?? '-'}</TD>
                    <TD className="text-sm">{c.owner?.name ?? '-'}</TD>
                    <TD className="text-right tabular-nums">{c.contractsCount}</TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDate(deleted ? c.deletedAt : c.updatedAt)}</TD>
                    {deleted && (
                      <TD className="text-right">
                        {can('crm.write') && <Button size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate(c.id)}><RotateCcw /> 복원</Button>}
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          {/* 작은 화면: 카드 */}
          <ul className="space-y-2 md:hidden">
            {data.items.map((c) => (
              <li key={c.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  {deleted ? <span className="font-medium">{c.name}</span> : <Link href={`/admin/crm/${c.id}`} className="font-medium hover:underline">{c.name}</Link>}
                  <div className="flex shrink-0 gap-1"><ClientKindBadge kind={c.kind} /><ClientStatusBadge status={c.status} /></div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {[c.parent?.name, c.phone, c.owner ? `담당 ${c.owner.name}` : null, `계약 ${c.contractsCount}건`].filter(Boolean).join(' · ')}
                </p>
                {deleted && can('crm.write') && (
                  <Button className="mt-2" size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate(c.id)}><RotateCcw /> 복원</Button>
                )}
              </li>
            ))}
          </ul>
          <Pagination page={data.page} totalPages={data.totalPages} onChange={setPage} />
        </>
      )}

      <ClientFormDialog open={creating} onOpenChange={setCreating} onSaved={(c) => router.push(`/admin/crm/${c.id}`)} />
    </>
  );
}
