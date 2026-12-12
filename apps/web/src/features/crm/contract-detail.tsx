'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiDelete, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDate, formatDateTime } from '@/lib/utils';
import { crmKeys, useContract } from './api';
import { ContractFormDialog, uploadContractFile } from './contract-form';
import { ContractStatusBadge, DdayBadge, contractAmount } from './ui';
import { BILLING_LABELS } from './types';

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function ContractDetailView({ id }: { id: string }) {
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const { data: k, isLoading, error } = useContract(id);
  const [editing, setEditing] = useState(false);
  const invalidate = () => qc.invalidateQueries({ queryKey: crmKeys.all });

  const remove = useMutation({
    mutationFn: () => apiDelete(`/crm/contracts/${id}`),
    onSuccess: () => { toast.success('계약을 삭제했습니다. (삭제된 항목 보기에서 복원할 수 있습니다)'); invalidate(); router.push('/admin/crm/contracts'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const restore = useMutation({
    mutationFn: () => apiPost(`/crm/contracts/${id}/restore`),
    onSuccess: () => { toast.success('계약을 복원했습니다.'); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const upload = useMutation({
    mutationFn: async (files: File[]) => { for (const f of files) await uploadContractFile(f, id); },
    onSuccess: () => { toast.success('파일을 첨부했습니다.'); qc.invalidateQueries({ queryKey: crmKeys.contract(id) }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const removeFile = useMutation({
    mutationFn: (fileId: string) => apiDelete(`/files/${fileId}`),
    onSuccess: () => { toast.success('첨부 파일을 삭제했습니다.'); qc.invalidateQueries({ queryKey: crmKeys.contract(id) }); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (error) return <ErrorState error={error} />;
  if (isLoading || !k) return <LoadingRows />;
  const writable = can('crm.write') && !k.deletedAt;
  const rows: [string, React.ReactNode][] = [
    ['거래처', <Link key="c" href={`/admin/crm/${k.clientId}`} className="hover:underline">{k.client.name}</Link>],
    ['계약 번호', k.number ?? '-'],
    ['기간', `${formatDate(k.startDate)} ~ ${k.endDate ? formatDate(k.endDate) : '기간 없음'}`],
    ['남은 날', k.daysLeft == null ? '-' : k.daysLeft >= 0 ? `${k.daysLeft}일` : `${-k.daysLeft}일 지남`],
    ['자동 갱신', k.autoRenew ? '예' : '아니오'],
    ['만료 알림', `종료 ${k.noticeDays}일 전부터`],
    ...('amount' in k ? [['금액', contractAmount(k)] as [string, React.ReactNode]] : []),
    ['청구 주기', k.billingCycle ? BILLING_LABELS[k.billingCycle] : '-'],
    ['사업 구분', k.businessUnit?.name ?? '-'],
    ['담당자', k.owner?.name ?? '미지정 (거래처·계약 편집 권한자 전원에게 알림)'],
    ['등록', `${k.createdBy?.name ?? '-'} · ${formatDateTime(k.createdAt)}`],
  ];

  return (
    <>
      <PageHeader
        title={k.title}
        description={`${k.client.name}${k.number ? ` · ${k.number}` : ''}`}
        actions={
          <>
            <DdayBadge contract={k} />
            <ContractStatusBadge status={k.status} />
            {writable && <Button variant="outline" onClick={() => setEditing(true)}><Pencil /> 수정</Button>}
            {writable && (
              <Button variant="outline" disabled={remove.isPending} onClick={() => window.confirm(`'${k.title}' 계약을 삭제할까요? 삭제된 항목 보기에서 복원할 수 있습니다.`) && remove.mutate()}>
                <Trash2 /> 삭제
              </Button>
            )}
          </>
        }
      />
      {k.deletedAt && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          <span>삭제된 계약입니다 ({formatDate(k.deletedAt)}).</span>
          {can('crm.write') && <Button size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate()}><RotateCcw /> 복원</Button>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>계약 정보</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {rows.map(([l, v]) => (
                <div key={l} className="flex gap-3"><dt className="w-20 shrink-0 text-muted-foreground">{l}</dt><dd className="min-w-0 break-words">{v}</dd></div>
              ))}
            </dl>
            {k.memo && <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{k.memo}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>첨부 파일</CardTitle>
            {writable && (
              <>
                <Button size="sm" variant="outline" disabled={upload.isPending} onClick={() => fileInput.current?.click()}><Paperclip /> 첨부</Button>
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  multiple
                  accept="application/pdf,image/*,.doc,.docx,.hwp,.hwpx"
                  onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) upload.mutate(files); }}
                />
              </>
            )}
          </CardHeader>
          <CardContent>
            {k.files.length === 0 ? <p className="text-sm text-muted-foreground">첨부된 계약서가 없습니다.</p> : (
              <ul className="space-y-2 text-sm">
                {k.files.map((f) => (
                  <li key={f.id} className="flex items-center gap-2">
                    <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {f.downloadable
                      ? <a href={f.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate hover:underline">{f.originalName}</a>
                      : <span className="min-w-0 truncate text-muted-foreground" title="검사 중이거나 차단된 파일">{f.originalName}</span>}
                    <span className="shrink-0 text-xs text-muted-foreground">{size(f.size)}</span>
                    {writable && (
                      <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" aria-label={`${f.originalName} 삭제`} onClick={() => window.confirm(`${f.originalName} 파일을 삭제할까요?`) && removeFile.mutate(f.id)}>
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <ContractFormDialog open={editing} onOpenChange={setEditing} contract={k} />
    </>
  );
}
