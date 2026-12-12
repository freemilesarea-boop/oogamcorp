'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiGet, apiPatch, apiPost, csrfToken } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { assetKeys, useAssetCategories } from './api';
import type { Asset, AssetDetail } from './types';

const AMOUNT_RE = /^\d{1,16}(\.\d{1,2})?$/;
const clean = (s: string) => s.replace(/[,\s원₩]/g, '');

/** 자산 사진·첨부 업로드 (기존 파일 모듈, 대상 ASSET) */
export async function uploadAssetFile(file: File, assetId: string) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('targetType', 'ASSET');
  fd.append('targetId', assetId);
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

/** 자산 등록·수정. 구입가 칸은 assets.cost 권한자에게만 보인다 (서버도 강제) */
export function AssetFormDialog({ open, onOpenChange, asset, onSaved }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  asset?: AssetDetail;
  onSaved?: (a: Asset) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        {open && <AssetForm asset={asset} onDone={(a) => { onOpenChange(false); if (a) onSaved?.(a); }} />}
      </DialogContent>
    </Dialog>
  );
}

function AssetForm({ asset, onDone }: { asset?: AssetDetail; onDone: (a?: Asset) => void }) {
  const qc = useQueryClient();
  const can = useCan();
  const canCost = can('assets.cost');
  const { data: categories = [] } = useAssetCategories();
  const clients = useQuery({
    queryKey: ['crm', 'client-options'],
    queryFn: () => apiGet<{ id: string; name: string }[]>('/crm/clients/options'),
    enabled: can('crm.read'),
    staleTime: 30_000,
    retry: false,
  });
  const [f, setF] = useState({
    categoryId: asset?.categoryId ?? '',
    name: asset?.name ?? '',
    tag: '',
    serialNumber: asset?.serialNumber ?? '',
    manufacturer: asset?.manufacturer ?? '',
    model: asset?.model ?? '',
    location: asset?.location ?? '',
    clientId: asset?.clientId ?? '',
    purchaseDate: asset?.purchaseDate ?? '',
    vendor: asset?.vendor ?? '',
    purchaseCost: asset?.purchaseCost ?? '',
    usefulLifeMonths: asset?.usefulLifeMonths ? String(asset.usefulLifeMonths) : '',
    warrantyEndDate: asset?.warrantyEndDate ?? '',
    licenseExpiryDate: asset?.licenseExpiryDate ?? '',
    licenseSeats: asset?.licenseSeats != null ? String(asset.licenseSeats) : '',
    notes: asset?.notes ?? '',
  });
  const [custom, setCustom] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(asset?.customFields ?? {}).map(([k, v]) => [k, v == null ? '' : String(v)])),
  );
  const [submitted, setSubmitted] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const category = categories.find((c) => c.id === f.categoryId);

  const errors = {
    categoryId: !f.categoryId ? '분류를 선택하세요.' : undefined,
    name: !f.name.trim() ? '자산 이름을 입력하세요.' : undefined,
    tag: f.tag && !/^[A-Za-z0-9-]{2,40}$/.test(f.tag) ? '영문·숫자·하이픈 2~40자' : undefined,
    purchaseCost: canCost && f.purchaseCost && !AMOUNT_RE.test(clean(f.purchaseCost)) ? '0 이상 숫자로 입력하세요.' : undefined,
    usefulLifeMonths: f.usefulLifeMonths && (!/^\d{1,3}$/.test(f.usefulLifeMonths) || Number(f.usefulLifeMonths) < 1) ? '1~600개월' : undefined,
    licenseSeats: f.licenseSeats && !/^\d{1,7}$/.test(f.licenseSeats) ? '0 이상 정수' : undefined,
  };
  const ok = Object.values(errors).every((e) => !e);

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        categoryId: f.categoryId,
        name: f.name.trim(),
        serialNumber: f.serialNumber.trim() || null,
        manufacturer: f.manufacturer.trim() || null,
        model: f.model.trim() || null,
        location: f.location.trim() || null,
        purchaseDate: f.purchaseDate || null,
        vendor: f.vendor.trim() || null,
        usefulLifeMonths: f.usefulLifeMonths ? Number(f.usefulLifeMonths) : null,
        warrantyEndDate: f.warrantyEndDate || null,
        notes: f.notes.trim() || null,
        customFields: custom,
      };
      if (can('crm.read')) body.clientId = f.clientId || null;
      if (category?.isSoftware) {
        body.licenseExpiryDate = f.licenseExpiryDate || null;
        body.licenseSeats = f.licenseSeats ? Number(f.licenseSeats) : null;
      } else if (asset) {
        body.licenseExpiryDate = null;
        body.licenseSeats = null;
      }
      if (canCost) body.purchaseCost = clean(f.purchaseCost) || null;
      if (!asset && f.tag.trim()) body.tag = f.tag.trim();
      return asset ? apiPatch<Asset>(`/assets/${asset.id}`, body) : apiPost<Asset>('/assets', body);
    },
    onSuccess: (a) => {
      toast.success(asset ? '자산을 수정했습니다.' : `자산을 등록했습니다: ${a.tag}`);
      void qc.invalidateQueries({ queryKey: assetKeys.all });
      onDone(a);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const err = (k: keyof typeof errors) => (submitted ? errors[k] : undefined);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{asset ? `${asset.tag} 수정` : '자산 등록'}</DialogTitle>
        <DialogDescription>자산 번호는 비워 두면 분류 접두어로 자동 발급됩니다 (예: OG-NB-0001).</DialogDescription>
      </DialogHeader>
      <form
        id="asset-form"
        className="grid max-h-[65vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2"
        onSubmit={(e) => { e.preventDefault(); setSubmitted(true); if (ok) save.mutate(); }}
      >
        <Field label="분류" htmlFor="as-cat" error={err('categoryId')}>
          <NativeSelect id="as-cat" value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">분류 선택</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
          </NativeSelect>
        </Field>
        <Field label="자산 이름" htmlFor="as-name" error={err('name')}><Input id="as-name" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="예: 맥북 프로 14" /></Field>
        {!asset && <Field label="자산 번호 (선택)" htmlFor="as-tag" error={err('tag')} hint="비우면 자동 발급"><Input id="as-tag" value={f.tag} onChange={(e) => set('tag', e.target.value)} /></Field>}
        <Field label="시리얼 번호" htmlFor="as-sn"><Input id="as-sn" value={f.serialNumber} onChange={(e) => set('serialNumber', e.target.value)} /></Field>
        <Field label="제조사" htmlFor="as-mf"><Input id="as-mf" value={f.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} /></Field>
        <Field label="모델" htmlFor="as-model"><Input id="as-model" value={f.model} onChange={(e) => set('model', e.target.value)} /></Field>
        <Field label="위치" htmlFor="as-loc"><Input id="as-loc" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="예: 본사 3층 / 강남점 카운터" /></Field>
        {can('crm.read') && (
          <Field label="설치 거래처 (매장 등)" htmlFor="as-client">
            <NativeSelect id="as-client" value={f.clientId} onChange={(e) => set('clientId', e.target.value)}>
              <option value="">없음</option>
              {(clients.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {asset?.client && !(clients.data ?? []).some((c) => c.id === asset.client!.id) && <option value={asset.client.id}>{asset.client.name}</option>}
            </NativeSelect>
          </Field>
        )}
        <Field label="구입일" htmlFor="as-pd"><Input id="as-pd" type="date" value={f.purchaseDate} onChange={(e) => set('purchaseDate', e.target.value)} /></Field>
        <Field label="구입처" htmlFor="as-vendor"><Input id="as-vendor" value={f.vendor} onChange={(e) => set('vendor', e.target.value)} /></Field>
        {canCost && <Field label="구입가 (원)" htmlFor="as-cost" error={err('purchaseCost')}><Input id="as-cost" inputMode="decimal" value={f.purchaseCost} onChange={(e) => set('purchaseCost', e.target.value)} /></Field>}
        <Field label="내용연수 (개월)" htmlFor="as-life" error={err('usefulLifeMonths')} hint={category ? `비우면 분류 기본값 ${category.usefulLifeMonths}개월` : undefined}>
          <Input id="as-life" inputMode="numeric" value={f.usefulLifeMonths} onChange={(e) => set('usefulLifeMonths', e.target.value)} />
        </Field>
        <Field label="보증 만료일" htmlFor="as-war"><Input id="as-war" type="date" value={f.warrantyEndDate} onChange={(e) => set('warrantyEndDate', e.target.value)} /></Field>
        {category?.isSoftware && (
          <>
            <Field label="라이선스 만료일" htmlFor="as-lic"><Input id="as-lic" type="date" value={f.licenseExpiryDate} onChange={(e) => set('licenseExpiryDate', e.target.value)} /></Field>
            <Field label="라이선스 수량(좌석)" htmlFor="as-seats" error={err('licenseSeats')}><Input id="as-seats" inputMode="numeric" value={f.licenseSeats} onChange={(e) => set('licenseSeats', e.target.value)} /></Field>
          </>
        )}
        {category?.fields.map((fd) => (
          <Field key={fd.key} label={fd.label} htmlFor={`as-cf-${fd.key}`}>
            <Input
              id={`as-cf-${fd.key}`}
              type={fd.type === 'date' ? 'date' : 'text'}
              inputMode={fd.type === 'number' ? 'decimal' : undefined}
              value={custom[fd.key] ?? ''}
              onChange={(e) => setCustom((c) => ({ ...c, [fd.key]: e.target.value }))}
            />
          </Field>
        ))}
        <div className="sm:col-span-2">
          <Field label="메모" htmlFor="as-notes"><Textarea id="as-notes" rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={() => onDone()}>취소</Button>
        <Button type="submit" form="asset-form" loading={save.isPending}>{asset ? '저장' : '등록'}</Button>
      </DialogFooter>
    </>
  );
}
