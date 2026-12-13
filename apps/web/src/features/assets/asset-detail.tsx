'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Camera, PackageCheck, PackageOpen, Pencil, Printer, Trash2, Wrench } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { UserPicker } from '@/components/admin/user-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiDelete, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { assetKeys, useAsset } from './api';
import { AssetFormDialog, uploadAssetFile } from './asset-form';
import { AssetStatusBadge, ExpiryBadges, todayInput, won } from './ui';
import { CONDITION_LABELS, MAINTENANCE_LABELS, type AssetDetail, type MaintenanceType, type ReturnCondition } from './types';

type Action = 'assign' | 'return' | 'transfer' | 'status' | 'maintenance' | null;

/** 자산 상세: 정보·사진·지급/점검 이력 타임라인과 지급·반납·이관·분실/폐기·점검 기록 */
export function AssetDetailView({ id }: { id: string }) {
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const photoInput = useRef<HTMLInputElement>(null);
  const { data: a, isLoading, error } = useAsset(id);
  const [action, setAction] = useState<Action>(null);
  const [editing, setEditing] = useState(false);
  const invalidate = () => qc.invalidateQueries({ queryKey: assetKeys.all });

  const remove = useMutation({
    mutationFn: () => apiDelete(`/assets/${id}`),
    onSuccess: () => { toast.success('자산을 삭제했습니다.'); invalidate(); router.push('/admin/assets'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const upload = useMutation({
    mutationFn: async (files: File[]) => { for (const f of files) await uploadAssetFile(f, id); },
    onSuccess: () => { toast.success('사진·파일을 첨부했습니다.'); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const removeFile = useMutation({
    mutationFn: (fileId: string) => apiDelete(`/files/${fileId}`),
    onSuccess: () => { toast.success('첨부 파일을 삭제했습니다.'); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const removeMaintenance = useMutation({
    mutationFn: (mid: string) => apiDelete(`/assets/${id}/maintenance/${mid}`),
    onSuccess: () => { toast.success('기록을 삭제했습니다.'); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (error) return <ErrorState error={error} />;
  if (isLoading || !a) return <LoadingRows />;
  const manage = can('assets.manage') && a.status !== 'DISPOSED';
  const photo = a.files.find((f) => f.isImage && f.downloadable);
  const rows: [string, React.ReactNode][] = [
    ['자산 번호', <span key="t" className="font-mono">{a.tag}</span>],
    ['분류', a.category.name],
    ['사용자', a.assignee ? a.assignee.name : '-'],
    ['위치', a.location ?? '-'],
    ...(a.client ? [['설치 거래처', can('crm.read') ? <Link key="c" href={`/admin/crm/${a.client.id}`} className="hover:underline">{a.client.name}</Link> : a.client.name] as [string, React.ReactNode]] : []),
    ['시리얼 번호', a.serialNumber ?? '-'],
    ['제조사·모델', [a.manufacturer, a.model].filter(Boolean).join(' ') || '-'],
    ['구입일', a.purchaseDate ?? '-'],
    ['구입처', a.vendor ?? '-'],
    ...('purchaseCost' in a ? [['구입가', won(a.purchaseCost)], ['장부가액', `${won(a.bookValue)} (내용연수 ${a.effectiveUsefulLifeMonths}개월)`]] as [string, React.ReactNode][] : []),
    ['보증 만료일', a.warrantyEndDate ?? '-'],
    ...(a.category.isSoftware ? [['라이선스 만료일', a.licenseExpiryDate ?? '-'], ['라이선스 수량', a.licenseSeats ?? '-']] as [string, React.ReactNode][] : []),
    ['다음 점검일', a.nextInspectionDate ?? '-'],
    ...a.category.fields.map((f) => [f.label, a.customFields[f.key] == null ? '-' : String(a.customFields[f.key])] as [string, React.ReactNode]),
    ['등록', `${a.createdBy?.name ?? '-'} · ${formatDateTime(a.createdAt)}`],
  ];

  // 이력 타임라인: 지급·반납·점검을 시간순(최신 먼저)으로
  const timeline = [
    ...a.assignments.flatMap((x) => [
      { at: x.assignedAt, key: `${x.id}-a`, title: `${x.user.name} 님에게 지급`, detail: [x.note, x.assignedBy ? `처리 ${x.assignedBy.name}` : null].filter(Boolean).join(' · ') },
      ...(x.returnedAt ? [{
        at: x.returnedAt, key: `${x.id}-r`, title: `${x.user.name} 님 반납${x.returnCondition ? ` (${CONDITION_LABELS[x.returnCondition]})` : ''}`,
        detail: [x.returnNote, x.returnedBy ? `처리 ${x.returnedBy.name}` : null].filter(Boolean).join(' · '),
      }] : []),
    ]),
    ...a.maintenances.map((m) => ({
      at: `${m.date}T00:00:00+09:00`, key: m.id, mid: m.id, title: `${MAINTENANCE_LABELS[m.type]}${m.vendor ? ` · ${m.vendor}` : ''}`,
      detail: [m.note, 'cost' in m && m.cost != null ? `비용 ${won(m.cost)}` : null, m.nextDueDate ? `다음 점검 ${m.nextDueDate}` : null].filter(Boolean).join(' · '),
    })),
  ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());

  return (
    <>
      <PageHeader
        title={a.name}
        description={`${a.tag} · ${a.category.name}`}
        actions={
          <>
            <ExpiryBadges asset={a} />
            <AssetStatusBadge status={a.status} />
            <Button variant="outline" asChild><Link href={`/admin/assets/labels?ids=${a.id}`}><Printer /> 라벨</Link></Button>
            {manage && <Button variant="outline" onClick={() => setEditing(true)}><Pencil /> 수정</Button>}
            {manage && a.assignments.length === 0 && (
              <Button variant="outline" disabled={remove.isPending} onClick={() => window.confirm(`${a.tag} 자산을 삭제할까요? 잘못 등록한 경우에만 삭제하세요.`) && remove.mutate()}><Trash2 /> 삭제</Button>
            )}
          </>
        }
      />
      {a.status === 'DISPOSED' && (
        <div className="mb-4 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm">폐기된 자산입니다{a.disposedAt ? ` (${formatDateTime(a.disposedAt)})` : ''}. 사유: {a.statusReason ?? '-'}</div>
      )}
      {a.status === 'LOST' && <div className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100">분실 처리된 자산입니다. 사유: {a.statusReason ?? '-'}</div>}

      {manage && (
        <div className="mb-4 flex flex-wrap gap-2">
          {a.status === 'IN_STOCK' && <Button onClick={() => setAction('assign')}><PackageOpen /> 지급</Button>}
          {a.status === 'ASSIGNED' && <Button onClick={() => setAction('return')}><PackageCheck /> 반납</Button>}
          {a.status === 'ASSIGNED' && <Button variant="outline" onClick={() => setAction('transfer')}><ArrowRightLeft /> 이관</Button>}
          <Button variant="outline" onClick={() => setAction('maintenance')}><Wrench /> 점검·수리 기록</Button>
          <Button variant="outline" onClick={() => setAction('status')}>상태 변경 (수리·분실·폐기)</Button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>자산 정보</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {rows.map(([l, v]) => (
                <div key={l} className="flex gap-3"><dt className="w-24 shrink-0 text-muted-foreground">{l}</dt><dd className="min-w-0 break-words">{v}</dd></div>
              ))}
            </dl>
            {a.notes && <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{a.notes}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>사진·첨부</CardTitle>
            {manage && (
              <>
                <Button size="sm" variant="outline" disabled={upload.isPending} onClick={() => photoInput.current?.click()}><Camera /> 첨부</Button>
                <input ref={photoInput} type="file" hidden multiple accept="image/*,application/pdf"
                  onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) upload.mutate(files); }} />
              </>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- 인증이 필요한 첨부 파일이라 next/image 최적화를 쓰지 않는다 */}
            {photo && <img src={photo.url} alt={`${a.name} 사진`} className="max-h-56 w-full rounded-md object-contain" />}
            {a.files.length === 0 ? <p className="text-sm text-muted-foreground">첨부된 사진이 없습니다.</p> : (
              <ul className="space-y-1 text-sm">
                {a.files.map((f) => (
                  <li key={f.id} className="flex items-center gap-2">
                    {f.downloadable ? <a href={f.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate hover:underline">{f.originalName}</a> : <span className="min-w-0 truncate text-muted-foreground">{f.originalName}</span>}
                    {manage && (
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
        <Card className="lg:col-span-3">
          <CardHeader><CardTitle>이력</CardTitle></CardHeader>
          <CardContent>
            {timeline.length === 0 ? <p className="text-sm text-muted-foreground">지급·점검 이력이 없습니다.</p> : (
              <ol className="relative space-y-3 border-l border-border pl-4" aria-label="자산 이력">
                {timeline.map((t) => (
                  <li key={t.key} className="relative">
                    <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-primary" aria-hidden />
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium">{t.title}</span>
                      <span className="text-xs text-muted-foreground">{formatDateTime(t.at)}</span>
                      {'mid' in t && manage && (
                        <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => window.confirm('이 기록을 삭제할까요?') && removeMaintenance.mutate(t.mid as string)}>삭제</button>
                      )}
                    </div>
                    {t.detail && <p className="text-xs text-muted-foreground">{t.detail}</p>}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      <AssetFormDialog open={editing} onOpenChange={setEditing} asset={a} />
      <ActionDialog asset={a} action={action} onClose={() => setAction(null)} />
    </>
  );
}

function ActionDialog({ asset, action, onClose }: { asset: AssetDetail; action: Action; onClose: () => void }) {
  return (
    <Dialog open={!!action} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{action && <ActionForm asset={asset} action={action} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function ActionForm({ asset, action, onClose }: { asset: AssetDetail; action: Exclude<Action, null>; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useCan();
  const [userIds, setUserIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [condition, setCondition] = useState<ReturnCondition>('GOOD');
  const [nextStatus, setNextStatus] = useState<'IN_STOCK' | 'IN_REPAIR'>('IN_STOCK');
  const [status, setStatus] = useState<'IN_STOCK' | 'IN_REPAIR' | 'LOST' | 'DISPOSED'>(asset.status === 'IN_STOCK' ? 'IN_REPAIR' : 'IN_STOCK');
  const [m, setM] = useState({ date: todayInput(), type: 'INSPECTION' as MaintenanceType, cost: '', vendor: '', nextDueDate: '' });

  const run = useMutation({
    mutationFn: () => {
      switch (action) {
        case 'assign': return apiPost(`/assets/${asset.id}/assign`, { userId: userIds[0], note: note || null });
        case 'transfer': return apiPost(`/assets/${asset.id}/transfer`, { userId: userIds[0], note: note || null });
        case 'return': return apiPost(`/assets/${asset.id}/return`, { condition, note: note || null, nextStatus });
        case 'status': return apiPost(`/assets/${asset.id}/status`, { status, reason: note || null });
        case 'maintenance':
          return apiPost(`/assets/${asset.id}/maintenance`, {
            date: m.date, type: m.type, vendor: m.vendor || null, note: note || null, nextDueDate: m.nextDueDate || null,
            ...(can('assets.cost') && m.cost ? { cost: m.cost.replace(/[,\s]/g, '') } : {}),
          });
      }
    },
    onSuccess: () => {
      toast.success({ assign: '지급했습니다.', transfer: '이관했습니다.', return: '반납 처리했습니다.', status: '상태를 바꿨습니다.', maintenance: '기록을 추가했습니다.' }[action]);
      void qc.invalidateQueries({ queryKey: assetKeys.all });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const title = { assign: '자산 지급', transfer: '다른 직원에게 이관', return: '자산 반납', status: '상태 변경', maintenance: '점검·수리 기록' }[action];
  const needsUser = action === 'assign' || action === 'transfer';
  const needsReason = action === 'status' && (status === 'LOST' || status === 'DISPOSED');
  const disabled = (needsUser && !userIds[0]) || (needsReason && !note.trim()) || (action === 'maintenance' && !m.date);
  const statusChoices = (asset.status === 'ASSIGNED' ? ['LOST', 'DISPOSED'] : ['IN_STOCK', 'IN_REPAIR', 'LOST', 'DISPOSED']).filter((s) => s !== asset.status) as typeof status[];

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title} — {asset.tag}</DialogTitle>
        <DialogDescription>
          {action === 'transfer' ? `현재 사용자 ${asset.assignee?.name ?? ''} 님의 지급 기록을 닫고 새 직원에게 지급합니다.`
            : action === 'status' ? '폐기는 되돌릴 수 없습니다. 지급 중인 자산을 분실·폐기하면 지급 기록도 함께 닫힙니다.'
              : action === 'return' ? `${asset.assignee?.name ?? ''} 님에게서 반납받습니다.`
                : action === 'assign' ? '자산은 한 번에 한 명에게만 지급할 수 있습니다. 지급받은 직원에게 알림이 갑니다.' : '다음 점검일을 넣으면 7일 전·당일에 관리자에게 알림이 갑니다.'}
        </DialogDescription>
      </DialogHeader>
      <form id="asset-action" className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!disabled) run.mutate(); }}>
        {needsUser && <Field label="직원"><UserPicker multiple={false} value={userIds} onChange={setUserIds} placeholder="직원 선택" exclude={asset.assigneeId ? [asset.assigneeId] : []} /></Field>}
        {action === 'return' && (
          <>
            <Field label="반납 상태" htmlFor="ret-cond">
              <NativeSelect id="ret-cond" value={condition} onChange={(e) => setCondition(e.target.value as ReturnCondition)}>
                {(Object.keys(CONDITION_LABELS) as ReturnCondition[]).map((k) => <option key={k} value={k}>{CONDITION_LABELS[k]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="반납 후" htmlFor="ret-next">
              <NativeSelect id="ret-next" value={nextStatus} onChange={(e) => setNextStatus(e.target.value as 'IN_STOCK' | 'IN_REPAIR')}>
                <option value="IN_STOCK">재고로</option><option value="IN_REPAIR">수리 중으로</option>
              </NativeSelect>
            </Field>
          </>
        )}
        {action === 'status' && (
          <Field label="새 상태" htmlFor="st-new">
            <NativeSelect id="st-new" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              {statusChoices.map((s) => <option key={s} value={s}>{{ IN_STOCK: '재고', IN_REPAIR: '수리 중', LOST: '분실', DISPOSED: '폐기 (되돌릴 수 없음)' }[s]}</option>)}
            </NativeSelect>
          </Field>
        )}
        {action === 'maintenance' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="날짜" htmlFor="mt-date"><Input id="mt-date" type="date" required value={m.date} onChange={(e) => setM({ ...m, date: e.target.value })} /></Field>
            <Field label="종류" htmlFor="mt-type">
              <NativeSelect id="mt-type" value={m.type} onChange={(e) => setM({ ...m, type: e.target.value as MaintenanceType })}>
                {(Object.keys(MAINTENANCE_LABELS) as MaintenanceType[]).map((k) => <option key={k} value={k}>{MAINTENANCE_LABELS[k]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="업체" htmlFor="mt-vendor"><Input id="mt-vendor" value={m.vendor} onChange={(e) => setM({ ...m, vendor: e.target.value })} /></Field>
            {can('assets.cost') && <Field label="비용 (원)" htmlFor="mt-cost"><Input id="mt-cost" inputMode="decimal" value={m.cost} onChange={(e) => setM({ ...m, cost: e.target.value })} /></Field>}
            <Field label="다음 점검일" htmlFor="mt-next"><Input id="mt-next" type="date" value={m.nextDueDate} onChange={(e) => setM({ ...m, nextDueDate: e.target.value })} /></Field>
          </div>
        )}
        <Field label={action === 'status' ? (needsReason ? '사유 (필수)' : '사유') : '메모'} htmlFor="act-note">
          <Textarea id="act-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {action === 'status' && status === 'DISPOSED' && <Badge variant="danger">폐기 후에는 수정·지급할 수 없습니다</Badge>}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>취소</Button>
        <Button type="submit" form="asset-action" loading={run.isPending} disabled={disabled} variant={action === 'status' && status === 'DISPOSED' ? 'danger' : 'default'}>확인</Button>
      </DialogFooter>
    </>
  );
}
