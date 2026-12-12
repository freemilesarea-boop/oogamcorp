'use client';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Checkbox, Switch } from '@/components/ui/misc';
import { useCan } from '@/lib/auth';
import { useDepartments } from '@/lib/directory';
import { uploadFile } from '@/features/files/upload';
import { RESOURCE_TYPE_LABEL, useReservationMutations, type Resource, type ResourceType } from './api';
import { hhmm, parseHhmm } from './time-grid';

const ROLE_LABEL: Record<string, string> = { OWNER: '대표', EXECUTIVE: '임원', MANAGER: '매니저', EMPLOYEE: '직원', GUEST: '게스트' };

/** 예약 자원 등록·수정 (reservations.manage): 기본 정보·사진·예약 규칙·승인자·이용 가능 역할/부서 */
export function ResourceDialog({ open, onOpenChange, resource }: { open: boolean; onOpenChange: (o: boolean) => void; resource?: Resource | null }) {
  const m = useReservationMutations();
  const can = useCan();
  const { data: departments = [] } = useDepartments();
  const [f, setF] = useState({
    name: '', type: 'ROOM' as ResourceType, location: '', capacity: '', description: '', active: true,
    minDurationMin: '30', maxDurationMin: '240', open: '08:00', close: '22:00', maxAdvanceDays: '60',
    requiresApproval: false, approverIds: [] as string[], allowedRoleKeys: [] as string[], allowedDepartmentIds: [] as string[],
    photoFileId: null as string | null,
  });
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    if (!open) return;
    setError(null);
    const r = resource;
    setF({
      name: r?.name ?? '', type: r?.type ?? 'ROOM', location: r?.location ?? '', capacity: r?.capacity ? String(r.capacity) : '', description: r?.description ?? '',
      active: r?.active ?? true, minDurationMin: String(r?.minDurationMin ?? 30), maxDurationMin: String(r?.maxDurationMin ?? 240),
      open: hhmm(r?.openMinute ?? 480), close: hhmm(r?.closeMinute ?? 1320), maxAdvanceDays: String(r?.maxAdvanceDays ?? 60),
      requiresApproval: r?.requiresApproval ?? false, approverIds: r?.approvers.map((a) => a.id) ?? [],
      allowedRoleKeys: r?.allowedRoleKeys ?? [], allowedDepartmentIds: r?.allowedDepartmentIds ?? [], photoFileId: r?.photoFileId ?? null,
    });
  }, [open, resource]);

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const up = await uploadFile(file);
      set({ photoFileId: up.id });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const openMinute = parseHhmm(f.open);
    const closeMinute = parseHhmm(f.close === '00:00' ? '24:00' : f.close);
    if (!f.name.trim()) return setError('이름을 입력하세요.');
    if (openMinute == null || closeMinute == null) return setError('예약 가능 시간을 확인하세요.');
    try {
      await m.saveResource.mutateAsync({
        id: resource?.id,
        name: f.name.trim(), type: f.type, location: f.location.trim() || null, capacity: f.capacity ? Number(f.capacity) : null,
        description: f.description.trim() || null, active: f.active,
        minDurationMin: Number(f.minDurationMin), maxDurationMin: Number(f.maxDurationMin), openMinute, closeMinute, maxAdvanceDays: Number(f.maxAdvanceDays),
        requiresApproval: f.requiresApproval, approverIds: f.approverIds, allowedRoleKeys: f.allowedRoleKeys, allowedDepartmentIds: f.allowedDepartmentIds,
        ...(f.photoFileId !== (resource?.photoFileId ?? null) ? { photoFileId: f.photoFileId } : {}),
      });
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{resource ? '자원 수정' : '자원 등록'}</DialogTitle>
          <DialogDescription>회의실·장비·차량 등 예약할 수 있는 자원과 예약 규칙을 정합니다.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[8rem_1fr_1fr_6rem]">
            <Field label="종류" htmlFor="rs-type">
              <NativeSelect id="rs-type" value={f.type} onChange={(e) => set({ type: e.target.value as ResourceType })}>
                {(Object.keys(RESOURCE_TYPE_LABEL) as ResourceType[]).map((t) => <option key={t} value={t}>{RESOURCE_TYPE_LABEL[t]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="이름" htmlFor="rs-name"><Input id="rs-name" value={f.name} onChange={(e) => set({ name: e.target.value })} maxLength={100} /></Field>
            <Field label="위치" htmlFor="rs-location"><Input id="rs-location" value={f.location} onChange={(e) => set({ location: e.target.value })} maxLength={100} placeholder="예: 본관 3층" /></Field>
            <Field label="수용 인원" htmlFor="rs-capacity"><Input id="rs-capacity" type="number" min={1} value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} /></Field>
          </div>
          <Field label="설명" htmlFor="rs-desc"><Textarea id="rs-desc" rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} /></Field>
          {can('files.write') && (
            <div className="flex items-center gap-2 text-sm">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-3 py-1.5 hover:bg-muted">
                <ImagePlus className="size-4" aria-hidden />{f.photoFileId ? '사진 바꾸기' : '사진 올리기'}
                <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.avif" className="sr-only" onChange={(e) => void onPhoto(e.target.files?.[0])} disabled={uploading} />
              </label>
              {f.photoFileId && <Button type="button" variant="ghost" size="sm" onClick={() => set({ photoFileId: null })}><Trash2 />사진 삭제</Button>}
              {uploading && <span className="text-muted-foreground">올리는 중…</span>}
            </div>
          )}

          <fieldset className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-5">
            <legend className="px-1 text-xs font-medium text-muted-foreground">예약 규칙</legend>
            <Field label="시작 가능" htmlFor="rs-open"><Input id="rs-open" type="time" step={900} value={f.open} onChange={(e) => set({ open: e.target.value })} /></Field>
            <Field label="종료 한도" htmlFor="rs-close" hint="자정까지는 00:00"><Input id="rs-close" type="time" step={900} value={f.close} onChange={(e) => set({ close: e.target.value })} /></Field>
            <Field label="최소(분)" htmlFor="rs-min"><Input id="rs-min" type="number" min={5} step={5} value={f.minDurationMin} onChange={(e) => set({ minDurationMin: e.target.value })} /></Field>
            <Field label="최대(분)" htmlFor="rs-max"><Input id="rs-max" type="number" min={5} step={5} value={f.maxDurationMin} onChange={(e) => set({ maxDurationMin: e.target.value })} /></Field>
            <Field label="사전 예약(일)" htmlFor="rs-adv"><Input id="rs-adv" type="number" min={0} max={366} value={f.maxAdvanceDays} onChange={(e) => set({ maxAdvanceDays: e.target.value })} /></Field>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm"><Switch checked={f.requiresApproval} onCheckedChange={(v) => set({ requiresApproval: v })} aria-label="승인 필요" />승인 필요</label>
              {f.requiresApproval && <Field label="승인자"><UserPicker value={f.approverIds} onChange={(ids) => set({ approverIds: ids })} placeholder="승인자 선택" /></Field>}
              <label className="flex items-center gap-2 text-sm"><Switch checked={f.active} onCheckedChange={(v) => set({ active: v })} aria-label="사용 중" />사용 중 (끄면 새 예약을 받지 않음)</label>
            </div>
            <div className="space-y-2 text-sm">
              <p className="text-xs font-medium text-muted-foreground">이용 가능 대상 (모두 비우면 전체)</p>
              <div className="flex flex-wrap gap-3">
                {Object.entries(ROLE_LABEL).map(([k, label]) => (
                  <label key={k} className="flex items-center gap-1.5"><Checkbox checked={f.allowedRoleKeys.includes(k)} onCheckedChange={() => set({ allowedRoleKeys: toggle(f.allowedRoleKeys, k) })} />{label}</label>
                ))}
              </div>
              {departments.length > 0 && (
                <div className="flex max-h-24 flex-wrap gap-3 overflow-y-auto">
                  {departments.map((d) => (
                    <label key={d.id} className="flex items-center gap-1.5"><Checkbox checked={f.allowedDepartmentIds.includes(d.id)} onCheckedChange={() => set({ allowedDepartmentIds: toggle(f.allowedDepartmentIds, d.id) })} />{d.name}</label>
                  ))}
                </div>
              )}
            </div>
          </div>
          {error && <p className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>닫기</Button>
            <Button type="submit" disabled={m.saveResource.isPending || uploading}>저장</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
