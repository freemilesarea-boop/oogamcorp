'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiPatch, apiPost } from '@/lib/api';
import { crmKeys, useClientOptions, useCrmBusinessUnits } from './api';
import { CLIENT_KIND_LABELS, CLIENT_STATUS_LABELS, type ClientItem, type ClientKind, type ClientStatus } from './types';

const BN_RE = /^\d{10}$/;

/** 거래처 등록·수정 */
export function ClientFormDialog({ open, onOpenChange, client, onSaved }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  client?: ClientItem;
  onSaved?: (c: ClientItem) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        {open && <ClientForm client={client} onDone={(c) => { onOpenChange(false); if (c) onSaved?.(c); }} />}
      </DialogContent>
    </Dialog>
  );
}

function ClientForm({ client, onDone }: { client?: ClientItem; onDone: (c?: ClientItem) => void }) {
  const qc = useQueryClient();
  const { data: units = [] } = useCrmBusinessUnits();
  const { data: options = [] } = useClientOptions();
  const [f, setF] = useState({
    name: client?.name ?? '',
    kind: (client?.kind ?? 'STORE') as ClientKind,
    status: (client?.status ?? 'ACTIVE') as ClientStatus,
    businessNumber: client?.businessNumberDisplay ?? '',
    representative: client?.representative ?? '',
    phone: client?.phone ?? '',
    email: client?.email ?? '',
    address: client?.address ?? '',
    website: client?.website ?? '',
    businessUnitId: client?.businessUnitId ?? '',
    parentId: client?.parentId ?? '',
    tags: (client?.tags ?? []).join(', '),
    memo: client?.memo ?? '',
  });
  const [ownerId, setOwnerId] = useState<string[]>(client?.ownerId ? [client.ownerId] : []);
  const [submitted, setSubmitted] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  const bnDigits = f.businessNumber.replace(/[\s-]/g, '');
  const bnError = bnDigits && !BN_RE.test(bnDigits) ? '사업자등록번호는 숫자 10자리입니다. (예: 123-45-67890)' : undefined;
  const nameError = !f.name.trim() ? '거래처 이름을 입력하세요.' : undefined;
  const ok = !bnError && !nameError;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(),
        kind: f.kind,
        status: f.status,
        businessNumber: bnDigits || null,
        representative: f.representative.trim() || null,
        phone: f.phone.trim() || null,
        email: f.email.trim() || null,
        address: f.address.trim() || null,
        website: f.website.trim() || null,
        businessUnitId: f.businessUnitId || null,
        parentId: f.parentId || null,
        ownerId: ownerId[0] ?? null,
        tags: f.tags.split(/[,\s]+/).map((t) => t.trim().replace(/^#/, '')).filter(Boolean),
        memo: f.memo.trim() || null,
      };
      return client ? apiPatch<ClientItem>(`/crm/clients/${client.id}`, body) : apiPost<ClientItem>('/crm/clients', body);
    },
    onSuccess: (c) => {
      toast.success(client ? '거래처를 수정했습니다.' : '거래처를 등록했습니다.');
      qc.invalidateQueries({ queryKey: crmKeys.all });
      onDone(c);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const parents = options.filter((o) => o.id !== client?.id);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{client ? '거래처 수정' : '거래처 등록'}</DialogTitle>
        <DialogDescription>매장·가맹본사·파트너·공급처 등 거래 상대를 관리합니다. 매장은 상위 거래처(가맹본사)를 지정할 수 있습니다.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); setSubmitted(true); if (ok) save.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <Field label="거래처 이름" htmlFor="cl-name" error={submitted ? nameError : undefined}>
              <Input id="cl-name" value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={200} placeholder="예: 오감카페 강남점" autoFocus />
            </Field>
          </div>
          <Field label="종류" htmlFor="cl-kind">
            <NativeSelect id="cl-kind" value={f.kind} onChange={(e) => set('kind', e.target.value)}>
              {(Object.keys(CLIENT_KIND_LABELS) as ClientKind[]).map((k) => <option key={k} value={k}>{CLIENT_KIND_LABELS[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="상태" htmlFor="cl-status">
            <NativeSelect id="cl-status" value={f.status} onChange={(e) => set('status', e.target.value)}>
              {(Object.keys(CLIENT_STATUS_LABELS) as ClientStatus[]).map((k) => <option key={k} value={k}>{CLIENT_STATUS_LABELS[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="사업자등록번호" htmlFor="cl-bn" error={bnError}>
            <Input id="cl-bn" inputMode="numeric" value={f.businessNumber} onChange={(e) => set('businessNumber', e.target.value)} maxLength={14} placeholder="123-45-67890" />
          </Field>
          <Field label="대표자" htmlFor="cl-rep">
            <Input id="cl-rep" value={f.representative} onChange={(e) => set('representative', e.target.value)} maxLength={50} />
          </Field>
          <Field label="전화" htmlFor="cl-phone">
            <Input id="cl-phone" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} maxLength={30} />
          </Field>
          <Field label="이메일" htmlFor="cl-email">
            <Input id="cl-email" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} maxLength={200} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="주소" htmlFor="cl-addr">
              <Input id="cl-addr" value={f.address} onChange={(e) => set('address', e.target.value)} maxLength={300} />
            </Field>
          </div>
          <Field label="웹사이트" htmlFor="cl-web">
            <Input id="cl-web" value={f.website} onChange={(e) => set('website', e.target.value)} maxLength={300} placeholder="https://" />
          </Field>
          <Field label="상위 거래처" htmlFor="cl-parent" hint="예: 매장이 속한 가맹본사">
            <NativeSelect id="cl-parent" value={f.parentId} onChange={(e) => set('parentId', e.target.value)}>
              <option value="">없음</option>
              {client?.parent && !parents.some((p) => p.id === client.parent!.id) && <option value={client.parent.id}>{client.parent.name}</option>}
              {parents.map((p) => <option key={p.id} value={p.id}>{p.name} ({CLIENT_KIND_LABELS[p.kind]})</option>)}
            </NativeSelect>
          </Field>
          <Field label="사업 구분" htmlFor="cl-unit">
            <NativeSelect id="cl-unit" value={f.businessUnitId} onChange={(e) => set('businessUnitId', e.target.value)}>
              <option value="">선택 안 함</option>
              {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </NativeSelect>
          </Field>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">담당자</p>
            <UserPicker value={ownerId} onChange={setOwnerId} multiple={false} placeholder="담당자 선택" />
          </div>
          <div className="sm:col-span-3">
            <Field label="태그" htmlFor="cl-tags" hint="쉼표 또는 공백으로 구분 (예: 듣다, 강남권)">
              <Input id="cl-tags" value={f.tags} onChange={(e) => set('tags', e.target.value)} />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <Field label="메모" htmlFor="cl-memo">
              <Textarea id="cl-memo" rows={3} value={f.memo} onChange={(e) => set('memo', e.target.value)} maxLength={5000} />
            </Field>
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
