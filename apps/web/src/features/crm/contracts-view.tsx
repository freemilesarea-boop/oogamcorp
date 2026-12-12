'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { crmKeys, useClientOptions, useContracts } from './api';
import { ContractFormDialog } from './contract-form';
import { ContractStatusBadge, DdayBadge, contractAmount } from './ui';
import { BILLING_LABELS, CONTRACT_STATUS_LABELS, type ContractStatus } from './types';

/** 계약 목록: 만료 임박(D-n) 필터·상태·거래처·담당자, CSV */
export function ContractsView() {
  const can = useCan();
  const router = useRouter();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const canAmount = can('crm.contracts.amount');
  const [filters, setFilters] = useState({ q: '', status: '', clientId: sp.get('clientId') ?? '' });
  const [expiring, setExpiring] = useState(sp.get('expiring') === 'true');
  const [deleted, setDeleted] = useState(false);
  const [ownerId, setOwnerId] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { data: clients = [] } = useClientOptions();

  const query = {
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    ...(ownerId[0] ? { ownerId: ownerId[0] } : {}),
    ...(expiring ? { expiring: 'true' } : {}),
    ...(deleted ? { deleted: 'true' } : {}),
  } as Record<string, string>;
  const { data, isLoading, error } = useContracts({ ...query, page, pageSize: 20 });
  const set = (k: keyof typeof filters, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };

  const restore = useMutation({
    mutationFn: (id: string) => apiPost(`/crm/contracts/${id}/restore`),
    onSuccess: () => { toast.success('계약을 복원했습니다.'); qc.invalidateQueries({ queryKey: crmKeys.all }); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Input aria-label="계약 검색" placeholder="계약명·번호·거래처 검색" value={filters.q} onChange={(e) => set('q', e.target.value)} className="w-full sm:w-56" />
        <NativeSelect aria-label="상태" value={filters.status} onChange={(e) => set('status', e.target.value)} className="w-28">
          <option value="">전체 상태</option>
          {(Object.keys(CONTRACT_STATUS_LABELS) as ContractStatus[]).map((s) => <option key={s} value={s}>{CONTRACT_STATUS_LABELS[s]}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="거래처" value={filters.clientId} onChange={(e) => set('clientId', e.target.value)} className="w-40">
          <option value="">전체 거래처</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </NativeSelect>
        <div className="w-40"><UserPicker value={ownerId} onChange={(v) => { setOwnerId(v); setPage(1); }} multiple={false} placeholder="담당자" /></div>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch checked={expiring} onCheckedChange={(v) => { setExpiring(v); setPage(1); }} aria-label="만료 임박만" /> 만료 임박만
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch checked={deleted} onCheckedChange={(v) => { setDeleted(v); setPage(1); }} aria-label="삭제된 항목 보기" /> 삭제된 항목 보기
        </label>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" asChild>
            <a href={`/api/v1/crm/contracts/export${qs(query)}`} download><Download /> CSV</a>
          </Button>
          {can('crm.write') && <Button onClick={() => setCreating(true)}><Plus /> 계약 등록</Button>}
        </div>
      </div>

      {error ? <ErrorState error={error} /> : isLoading || !data ? <LoadingRows /> : data.items.length === 0 ? (
        <EmptyState
          title={expiring ? '만료 임박 계약이 없습니다' : deleted ? '삭제된 계약이 없습니다' : '계약이 없습니다'}
          description={expiring ? '진행 중이면서 종료일이 알림 기간 안에 들어온 계약이 여기에 표시됩니다.' : undefined}
          action={!expiring && !deleted && can('crm.write') ? <Button onClick={() => setCreating(true)}><Plus /> 계약 등록</Button> : undefined}
        />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{data.total.toLocaleString('ko-KR')}건</p>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>계약</TH><TH>거래처</TH><TH>상태</TH><TH>기간</TH>
                  {canAmount && <TH className="text-right">금액</TH>}
                  <TH>담당자</TH>{deleted && <TH />}
                </TR>
              </THead>
              <TBody>
                {data.items.map((k) => (
                  <TR key={k.id} className={deleted ? '' : 'cursor-pointer'} onClick={() => !deleted && router.push(`/admin/crm/contracts/${k.id}`)}>
                    <TD className="max-w-72">
                      <Link href={`/admin/crm/contracts/${k.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{k.title}</Link>
                      <p className="truncate text-xs text-muted-foreground">{[k.number, k.autoRenew ? '자동 갱신' : null, k.billingCycle ? `${BILLING_LABELS[k.billingCycle]} 청구` : null].filter(Boolean).join(' · ')}</p>
                    </TD>
                    <TD className="text-sm">
                      <Link href={`/admin/crm/${k.clientId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{k.client.name}</Link>
                    </TD>
                    <TD><div className="flex gap-1"><ContractStatusBadge status={k.status} /><DdayBadge contract={k} /></div></TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDate(k.startDate)} ~ {k.endDate ? formatDate(k.endDate) : '기간 없음'}</TD>
                    {canAmount && <TD className="text-right tabular-nums">{contractAmount(k)}</TD>}
                    <TD className="text-sm">{k.owner?.name ?? '-'}</TD>
                    {deleted && (
                      <TD className="text-right">
                        {can('crm.write') && <Button size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate(k.id)}><RotateCcw /> 복원</Button>}
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="space-y-2 md:hidden">
            {data.items.map((k) => (
              <li key={k.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/admin/crm/contracts/${k.id}`} className="font-medium hover:underline">{k.title}</Link>
                  <div className="flex shrink-0 gap-1"><DdayBadge contract={k} /><ContractStatusBadge status={k.status} /></div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {[k.client.name, `${formatDate(k.startDate)} ~ ${k.endDate ? formatDate(k.endDate) : '기간 없음'}`, canAmount ? contractAmount(k) : null].filter(Boolean).join(' · ')}
                </p>
                {deleted && can('crm.write') && <Button className="mt-2" size="sm" variant="outline" onClick={() => restore.mutate(k.id)}><RotateCcw /> 복원</Button>}
              </li>
            ))}
          </ul>
          <Pagination page={data.page} totalPages={data.totalPages} onChange={setPage} />
        </>
      )}

      <ContractFormDialog open={creating} onOpenChange={setCreating} onSaved={(c) => router.push(`/admin/crm/contracts/${c.id}`)} />
    </>
  );
}
