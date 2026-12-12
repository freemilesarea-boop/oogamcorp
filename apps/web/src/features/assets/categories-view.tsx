'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Switch } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { assetKeys, useAssetCategories } from './api';
import type { AssetCategory, CategoryField } from './types';

/** 자산 분류 설정 (이름·자산 번호 접두어·기본 내용연수·소프트웨어 여부·추가 항목) */
export function CategoriesView() {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading, error } = useAssetCategories();
  const [editing, setEditing] = useState<AssetCategory | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/assets/categories/${id}`),
    onSuccess: () => { toast.success('분류를 삭제했습니다.'); void qc.invalidateQueries({ queryKey: assetKeys.all }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (error) return <ErrorState error={error} />;
  if (isLoading || !data) return <LoadingRows />;
  return (
    <>
      {can('assets.manage') && <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}><Plus /> 분류 추가</Button></div>}
      {data.length === 0 ? (
        <EmptyState title="자산 분류가 없습니다" description="예: 노트북(NB)·모니터(MN)·휴대폰(PH)·매장 플레이어(PL)·소프트웨어(SW)·가구(FN)" />
      ) : (
        <Table>
          <THead><TR><TH>분류</TH><TH>접두어</TH><TH>기본 내용연수</TH><TH>추가 항목</TH><TH className="text-right">자산 수</TH><TH /></TR></THead>
          <TBody>
            {data.map((c) => (
              <TR key={c.id}>
                <TD className="font-medium">{c.name} {c.isSoftware && <Badge variant="info">소프트웨어</Badge>}</TD>
                <TD className="font-mono text-sm">OG-{c.code}-</TD>
                <TD className="text-sm">{c.usefulLifeMonths}개월</TD>
                <TD className="text-xs text-muted-foreground">{c.fields.map((f) => f.label).join(', ') || '-'}</TD>
                <TD className="text-right tabular-nums">{c.assetCount}</TD>
                <TD className="text-right">
                  {can('assets.manage') && (
                    <div className="flex justify-end gap-1">
                      <Button size="icon-sm" variant="ghost" aria-label={`${c.name} 수정`} onClick={() => setEditing(c)}><Pencil /></Button>
                      <Button size="icon-sm" variant="ghost" aria-label={`${c.name} 삭제`} disabled={c.assetCount > 0} onClick={() => window.confirm(`${c.name} 분류를 삭제할까요?`) && remove.mutate(c.id)}><Trash2 /></Button>
                    </div>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>{editing && <CategoryForm value={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}</DialogContent>
      </Dialog>
    </>
  );
}

function CategoryForm({ value, onClose }: { value?: AssetCategory; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(value?.name ?? '');
  const [code, setCode] = useState(value?.code ?? '');
  const [life, setLife] = useState(String(value?.usefulLifeMonths ?? 60));
  const [isSoftware, setIsSoftware] = useState(value?.isSoftware ?? false);
  const [fields, setFields] = useState<CategoryField[]>(value?.fields ?? []);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), usefulLifeMonths: Number(life), isSoftware, fields: fields.filter((f) => f.key && f.label) };
      return value ? apiPatch(`/assets/categories/${value.id}`, body) : apiPost('/assets/categories', { ...body, code: code.trim().toUpperCase() });
    },
    onSuccess: () => { toast.success('분류를 저장했습니다.'); void qc.invalidateQueries({ queryKey: assetKeys.all }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const codeOk = /^[A-Z0-9]{2,6}$/.test(code.trim().toUpperCase());
  const ok = name.trim() && (value || codeOk) && /^\d{1,3}$/.test(life) && Number(life) >= 1;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{value ? '분류 수정' : '분류 추가'}</DialogTitle>
        <DialogDescription>자산 번호는 OG-접두어-0001 형식으로 자동 발급됩니다. 접두어는 만든 뒤 바꿀 수 없습니다.</DialogDescription>
      </DialogHeader>
      <form id="cat-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate(); }}>
        <Field label="분류 이름" htmlFor="cat-name"><Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 노트북" /></Field>
        <Field label="자산 번호 접두어" htmlFor="cat-code" hint="영문 대문자·숫자 2~6자 (예: NB)">
          <Input id="cat-code" value={code} disabled={!!value} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} />
        </Field>
        <Field label="기본 내용연수 (개월)" htmlFor="cat-life"><Input id="cat-life" inputMode="numeric" value={life} onChange={(e) => setLife(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm"><Switch checked={isSoftware} onCheckedChange={setIsSoftware} aria-label="소프트웨어 라이선스" /> 소프트웨어 라이선스 (만료일·수량 입력)</label>
        <div className="space-y-2">
          <p className="text-sm font-medium">추가 입력 항목</p>
          {fields.map((f, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label="항목 키" placeholder="키 (예: ram)" value={f.key} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} className="w-28" />
              <Input aria-label="항목 이름" placeholder="이름 (예: 메모리)" value={f.label} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <NativeSelect aria-label="항목 형식" value={f.type} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, type: e.target.value as CategoryField['type'] } : x)))} className="w-24">
                <option value="text">글자</option><option value="number">숫자</option><option value="date">날짜</option>
              </NativeSelect>
              <Button type="button" size="icon" variant="ghost" aria-label="항목 삭제" onClick={() => setFields(fields.filter((_, j) => j !== i))}><X /></Button>
            </div>
          ))}
          {fields.length < 20 && <Button type="button" size="sm" variant="outline" onClick={() => setFields([...fields, { key: '', label: '', type: 'text' }])}><Plus /> 항목 추가</Button>}
        </div>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>취소</Button>
        <Button type="submit" form="cat-form" loading={save.isPending} disabled={!ok}>저장</Button>
      </DialogFooter>
    </>
  );
}
