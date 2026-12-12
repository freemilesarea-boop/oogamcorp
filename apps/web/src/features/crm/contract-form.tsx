'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Paperclip, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Switch } from '@/components/ui/misc';
import { apiPatch, apiPost, csrfToken } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { crmKeys, useClientOptions, useCrmBusinessUnits } from './api';
import { todayInput } from './ui';
import { BILLING_LABELS, CONTRACT_STATUS_LABELS, type BillingCycle, type Contract, type ContractStatus } from './types';

const AMOUNT_RE = /^\d{1,16}(\.\d{1,2})?$/;
const clean = (v: string) => v.replace(/[,\s₩원]/g, '');

/** 계약 첨부 파일 업로드 (공용 파일 API, targetType=CONTRACT) */
export async function uploadContractFile(file: File, contractId: string) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('targetType', 'CONTRACT');
  fd.append('targetId', contractId);
  const res = await fetch('/api/v1/files', { method: 'POST', body: fd, headers: { 'X-CSRF-Token': csrfToken() ?? '' }, credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `파일 업로드 실패 (${res.status})`;
    try {
      const b = (await res.json()) as { message?: string | string[] };
      if (b.message) msg = Array.isArray(b.message) ? b.message.join('\n') : b.message;
    } catch { /* 본문 없음 */ }
    throw new Error(msg);
  }
}

/** 계약 등록·수정. 금액 칸은 계약 금액 열람 권한자에게만 보인다 (서버도 강제) */
export function ContractFormDialog({ open, onOpenChange, contract, clientId, onSaved }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  contract?: Contract;
  /** 거래처 상세에서 열 때 거래처 고정 */
  clientId?: string;
  onSaved?: (c: Contract) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        {open && <ContractForm contract={contract} fixedClientId={clientId} onDone={(c) => { onOpenChange(false); if (c) onSaved?.(c); }} />}
      </DialogContent>
    </Dialog>
  );
}

function ContractForm({ contract, fixedClientId, onDone }: { contract?: Contract; fixedClientId?: string; onDone: (c?: Contract) => void }) {
  const qc = useQueryClient();
  const can = useCan();
  const canAmount = can('crm.contracts.amount');
  const { data: options = [] } = useClientOptions();
  const { data: units = [] } = useCrmBusinessUnits();
  const fileInput = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({
    clientId: contract?.clientId ?? fixedClientId ?? '',
    title: contract?.title ?? '',
    number: contract?.number ?? '',
    status: (contract?.status ?? 'ACTIVE') as ContractStatus,
    startDate: contract?.startDate ?? todayInput(),
    endDate: contract?.endDate ?? '',
    noticeDays: String(contract?.noticeDays ?? 30),
    amount: contract?.amount ?? '',
    currency: contract?.currency ?? 'KRW',
    billingCycle: (contract?.billingCycle ?? '') as BillingCycle | '',
    businessUnitId: contract?.businessUnitId ?? '',
    memo: contract?.memo ?? '',
  });
  const [autoRenew, setAutoRenew] = useState(contract?.autoRenew ?? false);
  const [ownerId, setOwnerId] = useState<string[]>(contract?.ownerId ? [contract.ownerId] : []);
  const [files, setFiles] = useState<File[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  const errors = {
    clientId: !f.clientId ? '거래처를 선택하세요.' : undefined,
    title: !f.title.trim() ? '계약명을 입력하세요.' : undefined,
    startDate: !f.startDate ? '시작일을 입력하세요.' : undefined,
    endDate: f.endDate && f.startDate && f.endDate < f.startDate ? '종료일은 시작일 이후여야 합니다.' : undefined,
    noticeDays: !/^\d{1,3}$/.test(f.noticeDays) || Number(f.noticeDays) > 365 ? '0~365 사이로 입력하세요.' : undefined,
    amount: canAmount && f.amount && !AMOUNT_RE.test(clean(f.amount)) ? '0 이상, 소수점 2자리까지 숫자로 입력하세요.' : undefined,
  };
  const ok = Object.values(errors).every((e) => !e);

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        clientId: f.clientId,
        title: f.title.trim(),
        number: f.number.trim() || null,
        status: f.status,
        startDate: f.startDate,
        endDate: f.endDate || null,
        autoRenew,
        noticeDays: Number(f.noticeDays),
        currency: f.currency,
        billingCycle: f.billingCycle || null,
        businessUnitId: f.businessUnitId || null,
        ownerId: ownerId[0] ?? null,
        memo: f.memo.trim() || null,
      };
      if (canAmount) body.amount = clean(f.amount) || null;
      const saved = contract ? await apiPatch<Contract>(`/crm/contracts/${contract.id}`, body) : await apiPost<Contract>('/crm/contracts', body);
      for (const file of files) {
        try {
          await uploadContractFile(file, saved.id);
        } catch (e) {
          toast.warning(`계약은 저장되었지만 ${file.name} 업로드에 실패했습니다: ${(e as Error).message}`);
        }
      }
      return saved;
    },
    onSuccess: (c) => {
      toast.success(contract ? '계약을 수정했습니다.' : `계약을 등록했습니다. (${c.number ?? ''})`);
      qc.invalidateQueries({ queryKey: crmKeys.all });
      onDone(c);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{contract ? '계약 수정' : '계약 등록'}</DialogTitle>
        <DialogDescription>종료일 기준으로 알림 기간 안에 들어오면 &lsquo;만료 임박&rsquo;으로 표시하고 담당자에게 알림을 보냅니다.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); setSubmitted(true); if (ok) save.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="거래처" htmlFor="ct-client" error={submitted ? errors.clientId : undefined}>
              <NativeSelect id="ct-client" value={f.clientId} onChange={(e) => set('clientId', e.target.value)} disabled={!!fixedClientId}>
                <option value="">거래처 선택</option>
                {contract && !options.some((o) => o.id === contract.clientId) && <option value={contract.clientId}>{contract.client.name}</option>}
                {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </NativeSelect>
            </Field>
          </div>
          <Field label="계약 번호" htmlFor="ct-number" hint="비우면 자동 발급 (CT-연도-순번)">
            <Input id="ct-number" value={f.number} onChange={(e) => set('number', e.target.value)} maxLength={50} placeholder="자동" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="계약명" htmlFor="ct-title" error={submitted ? errors.title : undefined}>
              <Input id="ct-title" value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={200} placeholder="예: 매장 배경음악 서비스 이용 계약" />
            </Field>
          </div>
          <Field label="상태" htmlFor="ct-status">
            <NativeSelect id="ct-status" value={f.status} onChange={(e) => set('status', e.target.value)}>
              {(Object.keys(CONTRACT_STATUS_LABELS) as ContractStatus[]).map((s) => <option key={s} value={s}>{CONTRACT_STATUS_LABELS[s]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="시작일" htmlFor="ct-start" error={submitted ? errors.startDate : undefined}>
            <Input id="ct-start" type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />
          </Field>
          <Field label="종료일" htmlFor="ct-end" error={errors.endDate} hint="비우면 기간 없음">
            <Input id="ct-end" type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
          </Field>
          <Field label="만료 알림 (일 전)" htmlFor="ct-notice" error={errors.noticeDays}>
            <Input id="ct-notice" inputMode="numeric" value={f.noticeDays} onChange={(e) => set('noticeDays', e.target.value)} />
          </Field>
          <div className="flex items-center gap-2 sm:col-span-3">
            <Switch id="ct-renew" checked={autoRenew} onCheckedChange={setAutoRenew} aria-label="자동 갱신" />
            <label htmlFor="ct-renew" className="text-sm">자동 갱신 <span className="text-xs text-muted-foreground">(종료일이 지나면 청구 주기만큼, 주기가 없으면 1년 연장)</span></label>
          </div>
          {canAmount && (
            <Field label="계약 금액" htmlFor="ct-amount" error={submitted ? errors.amount : undefined}>
              <Input id="ct-amount" inputMode="decimal" className="text-right tabular-nums" value={f.amount} onChange={(e) => set('amount', e.target.value)} placeholder="0" />
            </Field>
          )}
          <Field label="통화" htmlFor="ct-cur">
            <NativeSelect id="ct-cur" value={f.currency} onChange={(e) => set('currency', e.target.value)}>
              {['KRW', 'USD', 'JPY', 'EUR'].map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </Field>
          <Field label="청구 주기" htmlFor="ct-cycle">
            <NativeSelect id="ct-cycle" value={f.billingCycle} onChange={(e) => set('billingCycle', e.target.value)}>
              <option value="">선택 안 함</option>
              {(Object.keys(BILLING_LABELS) as BillingCycle[]).map((b) => <option key={b} value={b}>{BILLING_LABELS[b]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="사업 구분" htmlFor="ct-unit">
            <NativeSelect id="ct-unit" value={f.businessUnitId} onChange={(e) => set('businessUnitId', e.target.value)}>
              <option value="">선택 안 함</option>
              {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </NativeSelect>
          </Field>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">담당자</p>
            <UserPicker value={ownerId} onChange={setOwnerId} multiple={false} placeholder="담당자 선택" />
          </div>
          <div className="sm:col-span-3">
            <Field label="메모" htmlFor="ct-memo">
              <Textarea id="ct-memo" rows={3} value={f.memo} onChange={(e) => set('memo', e.target.value)} maxLength={5000} />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <p className="mb-1.5 text-[13px] font-medium">계약서 첨부</p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {files.map((file, i) => (
                <span key={`${file.name}-${i}`} className="inline-flex items-center gap-1 rounded bg-muted px-2 py-1 text-xs">
                  <Paperclip className="size-3" /> {file.name}
                  <button type="button" aria-label={`${file.name} 선택 취소`} onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}><X className="size-3" /></button>
                </span>
              ))}
              <Button type="button" size="sm" variant="outline" onClick={() => fileInput.current?.click()}><Paperclip /> 파일 선택</Button>
              <input
                ref={fileInput}
                type="file"
                hidden
                multiple
                accept="application/pdf,image/*,.doc,.docx,.hwp,.hwpx"
                onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((fs) => [...fs, ...picked]); e.target.value = ''; }}
              />
              <span className="text-xs text-muted-foreground">저장 시 업로드됩니다.</span>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onDone()}>취소</Button>
          <Button type="submit" disabled={save.isPending}>{save.isPending ? '저장 중…' : '저장'}</Button>
        </DialogFooter>
      </form>
    </>
  );
}
