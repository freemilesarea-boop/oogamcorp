'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Mail, MapPin, Pencil, Phone, Plus, RotateCcw, Star, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/misc';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { formatDate, formatDateTime } from '@/lib/utils';
import { crmKeys, useClient } from './api';
import { ClientFormDialog } from './client-form';
import { ContractFormDialog } from './contract-form';
import { ClientKindBadge, ClientStatusBadge, ContractStatusBadge, DdayBadge, contractAmount } from './ui';
import { ACTIVITY_KIND_LABELS, CLIENT_STATUS_LABELS, type ActivityKind, type ClientDetail } from './types';

const krw = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? `₩${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}` : v;
};

export function ClientDetailView({ id }: { id: string }) {
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: c, isLoading, error } = useClient(id);
  const [editing, setEditing] = useState(false);
  const [addingContract, setAddingContract] = useState(false);
  const invalidate = () => qc.invalidateQueries({ queryKey: crmKeys.all });

  const remove = useMutation({
    mutationFn: () => apiDelete(`/crm/clients/${id}`),
    onSuccess: () => { toast.success('거래처를 삭제했습니다. (삭제된 항목 보기에서 복원할 수 있습니다)'); invalidate(); router.push('/admin/crm'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const restore = useMutation({
    mutationFn: () => apiPost(`/crm/clients/${id}/restore`),
    onSuccess: () => { toast.success('거래처를 복원했습니다.'); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (error) return <ErrorState error={error} />;
  if (isLoading || !c) return <LoadingRows />;
  const writable = can('crm.write') && !c.deletedAt;

  return (
    <>
      <PageHeader
        title={c.name}
        description={[c.parent ? `상위: ${c.parent.name}` : null, c.businessNumberDisplay ? `사업자 ${c.businessNumberDisplay}` : null, c.representative ? `대표 ${c.representative}` : null].filter(Boolean).join(' · ') || undefined}
        actions={
          <>
            <ClientKindBadge kind={c.kind} />
            <ClientStatusBadge status={c.status} />
            {writable && <Button variant="outline" onClick={() => setEditing(true)}><Pencil /> 수정</Button>}
            {writable && (
              <Button variant="outline" disabled={remove.isPending} onClick={() => window.confirm(`'${c.name}' 거래처를 삭제할까요? 삭제된 항목 보기에서 복원할 수 있습니다.`) && remove.mutate()}>
                <Trash2 /> 삭제
              </Button>
            )}
          </>
        }
      />
      {c.deletedAt && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          <span>삭제된 거래처입니다 ({formatDate(c.deletedAt)}).</span>
          {can('crm.write') && <Button size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate()}><RotateCcw /> 복원</Button>}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Overview c={c} />
          <ContractsCard c={c} writable={writable} onAdd={() => setAddingContract(true)} />
          <ActivitiesCard c={c} writable={writable} />
          {c.finance && <FinanceCard finance={c.finance} />}
        </div>
        <div className="space-y-4">
          <ContactsCard c={c} writable={writable} />
          <ChildrenCard c={c} />
        </div>
      </div>

      <ClientFormDialog open={editing} onOpenChange={setEditing} client={c} />
      <ContractFormDialog open={addingContract} onOpenChange={setAddingContract} clientId={c.id} />
    </>
  );
}

function Overview({ c }: { c: ClientDetail }) {
  const rows: [string, React.ReactNode][] = [
    ['상태', CLIENT_STATUS_LABELS[c.status]],
    ['담당자', c.owner?.name ?? '-'],
    ['사업 구분', c.businessUnit?.name ?? '-'],
    ['전화', c.phone ? <a href={`tel:${c.phone}`} className="hover:underline">{c.phone}</a> : '-'],
    ['이메일', c.email ? <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a> : '-'],
    ['웹사이트', c.website ? <a href={/^https?:\/\//.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noopener noreferrer" className="hover:underline">{c.website}</a> : '-'],
    ['주소', c.address ?? '-'],
    ['등록일', formatDate(c.createdAt)],
  ];
  return (
    <Card>
      <CardHeader><CardTitle>개요</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex gap-3"><dt className="w-20 shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
          ))}
        </dl>
        {c.tags.length > 0 && <div className="flex flex-wrap gap-1">{c.tags.map((t) => <Badge key={t} variant="muted">#{t}</Badge>)}</div>}
        {c.memo && <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{c.memo}</p>}
      </CardContent>
    </Card>
  );
}

function ContractsCard({ c, writable, onAdd }: { c: ClientDetail; writable: boolean; onAdd: () => void }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>계약 {c.contracts.length > 0 && <span className="text-muted-foreground">({c.contracts.length})</span>}</CardTitle>
        {writable && <Button size="sm" variant="outline" onClick={onAdd}><Plus /> 계약 추가</Button>}
      </CardHeader>
      <CardContent>
        {c.contracts.length === 0 ? <p className="text-sm text-muted-foreground">등록된 계약이 없습니다.</p> : (
          <ul className="divide-y divide-border">
            {c.contracts.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <Link href={`/admin/crm/contracts/${k.id}`} className="font-medium hover:underline">{k.title}</Link>
                  <p className="text-xs text-muted-foreground">
                    {[k.number, `${formatDate(k.startDate)} ~ ${k.endDate ? formatDate(k.endDate) : '기간 없음'}`, k.autoRenew ? '자동 갱신' : null, 'amount' in k ? contractAmount(k) : null].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex gap-1"><DdayBadge contract={k} /><ContractStatusBadge status={k.status} /></div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ActivitiesCard({ c, writable }: { c: ClientDetail; writable: boolean }) {
  const qc = useQueryClient();
  const me = useMe();
  const [kind, setKind] = useState<ActivityKind>('CALL');
  const [summary, setSummary] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const add = useMutation({
    mutationFn: () => apiPost(`/crm/clients/${c.id}/activities`, {
      kind,
      summary: summary.trim(),
      ...(occurredAt ? { occurredAt: new Date(occurredAt).toISOString() } : {}),
    }),
    onSuccess: () => { toast.success('응대 기록을 남겼습니다.'); setSummary(''); setOccurredAt(''); qc.invalidateQueries({ queryKey: crmKeys.client(c.id) }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (activityId: string) => apiDelete(`/crm/clients/${c.id}/activities/${activityId}`),
    onSuccess: () => { toast.success('기록을 삭제했습니다.'); qc.invalidateQueries({ queryKey: crmKeys.client(c.id) }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader><CardTitle>응대 기록 {c.activityTotal > 0 && <span className="text-muted-foreground">({c.activityTotal})</span>}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {writable && (
          <form className="space-y-2 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); if (summary.trim()) add.mutate(); }}>
            <div className="flex flex-wrap gap-2">
              <NativeSelect aria-label="기록 종류" value={kind} onChange={(e) => setKind(e.target.value as ActivityKind)} className="w-24">
                {(Object.keys(ACTIVITY_KIND_LABELS) as ActivityKind[]).map((k) => <option key={k} value={k}>{ACTIVITY_KIND_LABELS[k]}</option>)}
              </NativeSelect>
              <Input aria-label="일시" type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} className="w-52" title="비우면 지금" />
            </div>
            <Textarea aria-label="응대 내용" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={5000} placeholder="통화·미팅·방문 내용을 기록하세요" />
            <div className="flex justify-end"><Button size="sm" type="submit" disabled={!summary.trim() || add.isPending}>기록 추가</Button></div>
          </form>
        )}
        {c.activities.length === 0 ? <p className="text-sm text-muted-foreground">응대 기록이 없습니다.</p> : (
          <ol className="relative space-y-4 border-l border-border pl-4">
            {c.activities.map((a) => (
              <li key={a.id} className="relative">
                <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-foreground/60" aria-hidden />
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{ACTIVITY_KIND_LABELS[a.kind]}</Badge>
                  <span>{formatDateTime(a.occurredAt)}</span>
                  <span>· {a.author?.name ?? '-'}</span>
                  {writable && a.authorId === me.user.id && (
                    <button type="button" className="ml-auto hover:text-foreground" aria-label="기록 삭제" onClick={() => window.confirm('이 응대 기록을 삭제할까요?') && remove.mutate(a.id)}>
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm">{a.summary}</p>
              </li>
            ))}
          </ol>
        )}
        {c.activityTotal > c.activities.length && <p className="text-xs text-muted-foreground">최근 {c.activities.length}건만 표시합니다.</p>}
      </CardContent>
    </Card>
  );
}

function ContactsCard({ c, writable }: { c: ClientDetail; writable: boolean }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: '', title: '', phone: '', email: '' });
  const [primary, setPrimary] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: crmKeys.client(c.id) });
  const add = useMutation({
    mutationFn: () => apiPost(`/crm/clients/${c.id}/contacts`, { name: f.name.trim(), title: f.title.trim() || null, phone: f.phone.trim() || null, email: f.email.trim() || null, isPrimary: primary }),
    onSuccess: () => { toast.success('연락처를 추가했습니다.'); setF({ name: '', title: '', phone: '', email: '' }); setPrimary(false); setAdding(false); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const makePrimary = useMutation({
    mutationFn: (contactId: string) => apiPatch(`/crm/clients/${c.id}/contacts/${contactId}`, { isPrimary: true }),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (contactId: string) => apiDelete(`/crm/clients/${c.id}/contacts/${contactId}`),
    onSuccess: () => { toast.success('연락처를 삭제했습니다.'); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>담당자 연락처</CardTitle>
        {writable && !adding && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus /> 추가</Button>}
      </CardHeader>
      <CardContent className="space-y-3">
        {adding && (
          <form className="space-y-2 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) add.mutate(); }}>
            <Input aria-label="연락처 이름" placeholder="이름" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={100} autoFocus />
            <Input aria-label="직함" placeholder="직함 (예: 점장)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={100} />
            <Input aria-label="연락처 전화" type="tel" placeholder="전화" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={30} />
            <Input aria-label="연락처 이메일" type="email" placeholder="이메일" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} maxLength={200} />
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={primary} onCheckedChange={(v) => setPrimary(v === true)} aria-label="대표 연락처" /> 대표 연락처</label>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>취소</Button>
              <Button type="submit" size="sm" disabled={!f.name.trim() || add.isPending}>저장</Button>
            </div>
          </form>
        )}
        {c.contacts.length === 0 && !adding ? <p className="text-sm text-muted-foreground">등록된 연락처가 없습니다.</p> : (
          <ul className="space-y-3">
            {c.contacts.map((ct) => (
              <li key={ct.id} className="text-sm">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium">{ct.name}</span>
                  {ct.title && <span className="text-xs text-muted-foreground">{ct.title}</span>}
                  {ct.isPrimary && <Badge variant="info">대표</Badge>}
                  {writable && (
                    <span className="ml-auto flex gap-1 text-muted-foreground">
                      {!ct.isPrimary && (
                        <button type="button" aria-label={`${ct.name} 대표 연락처로 지정`} title="대표 연락처로 지정" className="hover:text-foreground" onClick={() => makePrimary.mutate(ct.id)}><Star className="size-3.5" /></button>
                      )}
                      <button type="button" aria-label={`${ct.name} 연락처 삭제`} className="hover:text-foreground" onClick={() => window.confirm(`${ct.name} 연락처를 삭제할까요?`) && remove.mutate(ct.id)}><Trash2 className="size-3.5" /></button>
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-col gap-0.5 text-xs text-muted-foreground">
                  {ct.phone && <a href={`tel:${ct.phone}`} className="inline-flex items-center gap-1 hover:underline"><Phone className="size-3" /> {ct.phone}</a>}
                  {ct.email && <a href={`mailto:${ct.email}`} className="inline-flex items-center gap-1 hover:underline"><Mail className="size-3" /> {ct.email}</a>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ChildrenCard({ c }: { c: ClientDetail }) {
  if (c.kind !== 'FRANCHISE_HQ' && c.children.length === 0) return null;
  return (
    <Card>
      <CardHeader><CardTitle>소속 매장 <span className="text-muted-foreground">({c.childrenCount})</span></CardTitle></CardHeader>
      <CardContent>
        {c.children.length === 0 ? <EmptyState title="소속 매장이 없습니다" description="매장 등록 시 상위 거래처로 이 본사를 지정하세요." /> : (
          <ul className="divide-y divide-border">
            {c.children.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <Link href={`/admin/crm/${s.id}`} className="font-medium hover:underline">{s.name}</Link>
                  {s.address && <p className="flex items-center gap-1 truncate text-xs text-muted-foreground"><MapPin className="size-3" /> {s.address}</p>}
                </div>
                <ClientStatusBadge status={s.status} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function FinanceCard({ finance }: { finance: NonNullable<ClientDetail['finance']> }) {
  return (
    <Card>
      <CardHeader><CardTitle>연결된 재무 거래 <span className="text-muted-foreground">({finance.count})</span></CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-3 gap-2 text-sm">
          {[['수입', finance.revenue], ['지출', finance.expense], ['차액', finance.net]].map(([l, v]) => (
            <div key={l} className="rounded-md border border-border p-2"><dt className="text-xs text-muted-foreground">{l}</dt><dd className="mt-0.5 font-semibold tabular-nums">{krw(v)}</dd></div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">반려된 거래를 제외한 합계 (부가세 포함)</p>
        {finance.items.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {finance.items.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-1.5">
                <Link href={`/admin/finance/transactions?id=${t.id}`} className="min-w-0 truncate hover:underline">
                  <span className="text-muted-foreground">{formatDate(t.txDate)}</span> {t.description}
                </Link>
                <span className={t.type === 'EXPENSE' ? 'tabular-nums text-muted-foreground' : 'tabular-nums'}>{t.type === 'EXPENSE' ? '-' : '+'}{krw(t.totalAmount)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
