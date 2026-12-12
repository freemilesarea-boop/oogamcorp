'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import { financeKeys, useBusinessUnits } from './api';
import type { BusinessUnit } from './types';

/** 사업 구분 관리: 추가 · 사용 중지/다시 사용 · 삭제(예산·거래에 쓰인 적 있으면 서버가 사용 중지로 처리) */
export function BusinessUnitsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const units = useBusinessUnits(true);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['finance', 'business-units'] });
  const onError = (e: unknown) => toast.error((e as Error).message);

  const create = useMutation({
    mutationFn: () => apiPost('/finance/business-units', { name: name.trim(), code: code.trim().toUpperCase() }),
    onSuccess: () => { toast.success('사업 구분을 추가했습니다.'); setName(''); setCode(''); void refresh(); },
    onError,
  });
  const toggle = useMutation({
    mutationFn: (u: BusinessUnit) => apiPatch(`/finance/business-units/${u.id}`, { isActive: !u.isActive }),
    onSuccess: () => { void refresh(); void qc.invalidateQueries({ queryKey: financeKeys.all }); },
    onError,
  });
  const remove = useMutation({
    mutationFn: (u: BusinessUnit) => apiDelete<{ deactivated: boolean }>(`/finance/business-units/${u.id}`),
    onSuccess: (r) => {
      toast.success(r.deactivated ? '예산·거래에 쓰인 사업 구분이라 삭제 대신 사용 중지했습니다.' : '사업 구분을 삭제했습니다.');
      void refresh();
    },
    onError,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>사업 구분 관리</DialogTitle>
          <DialogDescription>예산·거래에 한 번이라도 쓰인 사업 구분은 기록 보존을 위해 삭제 대신 사용 중지됩니다.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-[1fr_7rem_auto] items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim() && code.trim()) create.mutate(); }}>
          <Field label="이름" htmlFor="bu-name"><Input id="bu-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="예: AI 교육" /></Field>
          <Field label="코드" htmlFor="bu-code"><Input id="bu-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={20} placeholder="EDU" /></Field>
          <Button type="submit" loading={create.isPending} disabled={!name.trim() || code.trim().length < 2}><Plus />추가</Button>
        </form>
        {units.isLoading ? <LoadingRows rows={3} /> : units.error ? <ErrorState error={units.error} /> : !units.data?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">등록된 사업 구분이 없습니다.</p>
        ) : (
          <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto">
            {units.data.map((u) => {
              const used = (u._count?.budgets ?? 0) + (u._count?.transactions ?? 0);
              return (
                <li key={u.id} className="flex items-center gap-2 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{u.name} <span className="text-xs font-normal text-muted-foreground">{u.code}</span>{!u.isActive && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">사용 중지</span>}</span>
                    <span className="block text-xs text-muted-foreground">예산 {u._count?.budgets ?? 0}건 · 거래 {u._count?.transactions ?? 0}건</span>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(u)} loading={toggle.isPending && toggle.variables?.id === u.id}>
                    {u.isActive ? '사용 중지' : <><RotateCcw />다시 사용</>}
                  </Button>
                  <Button size="icon-sm" variant="ghost" className="text-danger" aria-label={`${u.name} 삭제`} loading={remove.isPending && remove.variables?.id === u.id}
                    onClick={() => window.confirm(used ? `"${u.name}"은(는) 예산·거래 ${used}건에 쓰여 삭제할 수 없어 사용 중지됩니다. 계속할까요?` : `"${u.name}" 사업 구분을 삭제할까요?`) && remove.mutate(u)}>
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>닫기</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
