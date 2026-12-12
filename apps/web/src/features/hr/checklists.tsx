'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { UserPicker } from '@/components/admin/user-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Checkbox, Switch } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ProgressBar } from '@/features/projects/ui';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { useOpenAssignments } from '@/features/assets/api';
import { assetReturnItemTitle, EmployeeAssets, useAssetsAvailable } from '@/features/assets/employee-assets';
import {
  ASSIGNEE_LABELS, hrKeys, KIND_LABELS, type AssigneeRole, type ChecklistDetail, type ChecklistKind, type ChecklistSummary, type ChecklistTemplate, type MyChecklistItem, type TemplateItem,
} from './api';

const onErr = (e: unknown) => toast.error((e as Error).message);
const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const pct = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

// ───────────── 시작 대화상자 (관리 화면·직원 상세 공용) ─────────────

export function StartChecklistDialog({ open, onOpenChange, userId: fixedUserId, userName, kind: fixedKind }: {
  open: boolean; onOpenChange: (o: boolean) => void; userId?: string; userName?: string; kind?: ChecklistKind;
}) {
  const qc = useQueryClient();
  const templates = useQuery({ queryKey: hrKeys.templates, queryFn: () => apiGet<ChecklistTemplate[]>('/hr/checklists/templates'), enabled: open });
  const [userIds, setUserIds] = useState<string[]>(fixedUserId ? [fixedUserId] : []);
  const [kind, setKind] = useState<ChecklistKind>(fixedKind ?? 'ONBOARDING');
  const [templateId, setTemplateId] = useState('');
  const [startDate, setStartDate] = useState(today());
  const [addAssetReturn, setAddAssetReturn] = useState(true);
  useEffect(() => {
    if (open) { setUserIds(fixedUserId ? [fixedUserId] : []); setKind(fixedKind ?? 'ONBOARDING'); setTemplateId(''); setStartDate(today()); setAddAssetReturn(true); }
  }, [open, fixedUserId, fixedKind]);
  const choices = (templates.data ?? []).filter((t) => t.kind === kind && t.isActive);
  // 11단계: 퇴사 체크리스트 — 미반납 자산이 있으면 '자산 반납' 할 일을 제안한다 (assets.read 권한자)
  const assetsAvailable = useAssetsAvailable();
  const openAssets = useOpenAssignments(userIds[0] ?? '', open && kind === 'OFFBOARDING' && assetsAvailable);
  const unreturned = kind === 'OFFBOARDING' ? openAssets.data ?? [] : [];
  const start = useMutation({
    mutationFn: () => apiPost<ChecklistDetail>('/hr/checklists', {
      userId: userIds[0], kind, startDate, ...(templateId ? { templateId } : {}),
      ...(unreturned.length && addAssetReturn ? { extraItems: [{ title: assetReturnItemTitle(unreturned), assigneeRole: 'EMPLOYEE', dueOffsetDays: 0 }] } : {}),
    }),
    onSuccess: (c) => {
      toast.success(`${c.subject.name} 님의 ${KIND_LABELS[c.kind]} 체크리스트를 시작했습니다. 담당자에게 알림을 보냈습니다.`);
      void qc.invalidateQueries({ queryKey: ['hr', 'checklists'] });
      void qc.invalidateQueries({ queryKey: hrKeys.myItems });
      onOpenChange(false);
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{userName ? `${userName} 님 ` : ''}{fixedKind ? `${KIND_LABELS[fixedKind]} ` : ''}체크리스트 시작</DialogTitle>
          <DialogDescription>양식의 할 일을 만들고 담당자(대상 직원·부서장·나)에게 알림을 보냅니다. 마감일은 기준일에서 양식의 일수만큼 더한 날입니다.</DialogDescription>
        </DialogHeader>
        <form id="start-checklist" className="space-y-3" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
          {!fixedUserId && <Field label="대상 직원"><UserPicker multiple={false} value={userIds} onChange={setUserIds} placeholder="직원 선택" /></Field>}
          {!fixedKind && (
            <Field label="종류" htmlFor="cl-kind">
              <NativeSelect id="cl-kind" value={kind} onChange={(e) => { setKind(e.target.value as ChecklistKind); setTemplateId(''); }}>
                <option value="ONBOARDING">입사</option><option value="OFFBOARDING">퇴사</option>
              </NativeSelect>
            </Field>
          )}
          <Field label="양식" htmlFor="cl-template">
            <NativeSelect id="cl-template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">{choices[0] ? `${choices[0].name} (기본)` : '양식 불러오는 중…'}</option>
              {choices.slice(1).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label={kind === 'ONBOARDING' ? '입사일(기준일)' : '퇴사일(기준일)'} htmlFor="cl-start"><Input id="cl-start" type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
          {unreturned.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <p>반납하지 않은 자산이 {unreturned.length}건 있습니다: {unreturned.map((x) => `${x.asset.name}(${x.asset.tag})`).join(', ')}</p>
              <label className="mt-2 flex items-center gap-2">
                <Checkbox checked={addAssetReturn} onCheckedChange={(v) => setAddAssetReturn(v === true)} aria-label="자산 반납 할 일 추가" /> ‘자산 반납’ 할 일을 체크리스트에 추가
              </label>
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button type="submit" form="start-checklist" loading={start.isPending} disabled={!userIds[0]}>시작</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 체크리스트 카드 ─────────────

function ChecklistItems({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.checklist(id), queryFn: () => apiGet<ChecklistDetail>(`/hr/checklists/${id}`) });
  const toggle = useMutation({
    mutationFn: ({ itemId, done }: { itemId: string; done: boolean }) => apiPost<ChecklistDetail>(`/hr/checklists/items/${itemId}/toggle`, { done }),
    onSuccess: (d) => {
      qc.setQueryData(hrKeys.checklist(id), d);
      void qc.invalidateQueries({ queryKey: ['hr', 'checklists', 'list'] });
      void qc.invalidateQueries({ queryKey: hrKeys.myItems });
      void qc.invalidateQueries({ queryKey: hrKeys.myChecklists });
    },
    onError: onErr,
  });
  if (q.isLoading) return <LoadingRows rows={3} />;
  if (q.error) return <ErrorState error={q.error} />;
  const now = today();
  return (
    <ul className="divide-y divide-border">
      {q.data!.items.map((it) => (
        <li key={it.id} className="flex items-center gap-3 py-2 text-sm">
          <Checkbox id={`ci-${it.id}`} checked={!!it.doneAt} disabled={!it.canToggle || toggle.isPending} onCheckedChange={(v) => toggle.mutate({ itemId: it.id, done: v === true })} aria-label={`${it.title} 완료`} />
          <label htmlFor={`ci-${it.id}`} className={`flex-1 ${it.doneAt ? 'text-muted-foreground line-through' : ''}`}>{it.title}</label>
          <span className="text-xs text-muted-foreground">{it.assignee?.name ?? '-'}</span>
          <span className={`w-24 text-right text-xs tabular-nums ${!it.doneAt && it.dueDate && it.dueDate < now ? 'font-medium text-danger' : 'text-muted-foreground'}`}>{it.dueDate ?? ''}</span>
        </li>
      ))}
    </ul>
  );
}

function ChecklistCard({ c, onDelete }: { c: ChecklistSummary; onDelete?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={c.kind === 'ONBOARDING' ? 'info' : 'warning'}>{KIND_LABELS[c.kind]}</Badge>
        <button className="font-medium hover:underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{c.subject.name}</button>
        <span className="text-xs text-muted-foreground">{c.subject.department ?? ''} · 기준일 {c.startDate}{c.templateName ? ` · ${c.templateName}` : ''}</span>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{c.done}/{c.total}{c.completedAt ? ` · 완료 ${formatDateTime(c.completedAt)}` : ''}</span>
        {onDelete && <Button size="icon-sm" variant="ghost" aria-label="체크리스트 삭제" onClick={onDelete}><Trash2 /></Button>}
      </div>
      <ProgressBar value={pct(c.done, c.total)} className="mt-3" label={`${c.subject.name} ${KIND_LABELS[c.kind]} 진행률`} />
      {open && <div className="mt-3"><ChecklistItems id={c.id} /></div>}
      {open && c.kind === 'OFFBOARDING' && !c.completedAt && <EmployeeAssets userId={c.subject.id} />}
      {!open && <button className="mt-2 text-xs text-muted-foreground hover:underline" onClick={() => setOpen(true)}>할 일 보기</button>}
    </Card>
  );
}

// ───────────── 관리 화면 ─────────────

export function ChecklistsAdminView() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'open' | 'done' | 'templates'>('open');
  const [starting, setStarting] = useState(false);
  const list = useQuery({ queryKey: hrKeys.checklists(tab), queryFn: () => apiGet<ChecklistSummary[]>('/hr/checklists', { status: tab }), enabled: tab !== 'templates' });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/hr/checklists/${id}`),
    onSuccess: () => { toast.success('삭제했습니다.'); void qc.invalidateQueries({ queryKey: ['hr', 'checklists'] }); },
    onError: onErr,
  });
  const body = list.isLoading ? <LoadingRows /> : list.error ? <ErrorState error={list.error} /> : !list.data?.length ? (
    <EmptyState icon={ClipboardCheck} title={tab === 'open' ? '진행 중인 체크리스트가 없습니다' : '완료된 체크리스트가 없습니다'} description="직원을 고르고 입사·퇴사 체크리스트를 시작하세요." />
  ) : (
    <div className="space-y-3">{list.data.map((c) => <ChecklistCard key={c.id} c={c} onDelete={() => confirm(`${c.subject.name} 님의 ${KIND_LABELS[c.kind]} 체크리스트를 삭제할까요?`) && remove.mutate(c.id)} />)}</div>
  );
  return (
    <div>
      <PageHeader title="입사·퇴사 체크리스트" description="입사·퇴사 때 해야 할 일을 양식으로 관리하고, 담당자별로 나눠 진행 상황을 봅니다." actions={<Button onClick={() => setStarting(true)}><Plus /> 체크리스트 시작</Button>} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList><TabsTrigger value="open">진행 중</TabsTrigger><TabsTrigger value="done">완료</TabsTrigger><TabsTrigger value="templates">양식</TabsTrigger></TabsList>
        <TabsContent value="open">{tab === 'open' && body}</TabsContent>
        <TabsContent value="done">{tab === 'done' && body}</TabsContent>
        <TabsContent value="templates"><TemplatesEditor /></TabsContent>
      </Tabs>
      <StartChecklistDialog open={starting} onOpenChange={setStarting} />
    </div>
  );
}

function TemplatesEditor() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.templates, queryFn: () => apiGet<ChecklistTemplate[]>('/hr/checklists/templates') });
  const [editing, setEditing] = useState<ChecklistTemplate | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/hr/checklists/templates/${id}`),
    onSuccess: () => { toast.success('양식을 삭제했습니다.'); void qc.invalidateQueries({ queryKey: hrKeys.templates }); },
    onError: onErr,
  });
  if (q.isLoading) return <LoadingRows />;
  if (q.error) return <ErrorState error={q.error} />;
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><Button variant="outline" onClick={() => setEditing('new')}><Plus /> 새 양식</Button></div>
      {q.data!.map((t) => (
        <Card key={t.id} className="p-4">
          <div className="flex items-center gap-3">
            <Badge variant={t.kind === 'ONBOARDING' ? 'info' : 'warning'}>{KIND_LABELS[t.kind]}</Badge>
            <span className="font-medium">{t.name}</span>
            {!t.isActive && <Badge variant="muted">사용 안 함</Badge>}
            <span className="ml-auto text-xs text-muted-foreground">할 일 {t.items.length}개</span>
            <Button size="icon-sm" variant="ghost" aria-label={`${t.name} 편집`} onClick={() => setEditing(t)}><Pencil /></Button>
            <Button size="icon-sm" variant="ghost" aria-label={`${t.name} 삭제`} onClick={() => confirm(`‘${t.name}’ 양식을 삭제할까요? 이미 시작한 체크리스트는 남습니다.`) && remove.mutate(t.id)}><Trash2 /></Button>
          </div>
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-muted-foreground">
            {t.items.map((it, i) => <li key={i}>{it.title} <span className="text-xs">· {ASSIGNEE_LABELS[it.assigneeRole ?? 'HR']} · 기준일 {it.dueOffsetDays >= 0 ? '+' : ''}{it.dueOffsetDays}일</span></li>)}
          </ol>
        </Card>
      ))}
      <TemplateDialog value={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function TemplateDialog({ value, onClose }: { value: ChecklistTemplate | 'new' | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<ChecklistKind>('ONBOARDING');
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [items, setItems] = useState<TemplateItem[]>([]);
  useEffect(() => {
    if (value === 'new') { setKind('ONBOARDING'); setName(''); setIsActive(true); setItems([{ title: '', assigneeRole: 'HR', dueOffsetDays: 0 }]); }
    else if (value) { setKind(value.kind); setName(value.name); setIsActive(value.isActive); setItems(value.items.map((i) => ({ ...i }))); }
  }, [value]);
  const save = useMutation({
    mutationFn: () => {
      const clean = items.filter((i) => i.title.trim()).map((i) => ({ title: i.title.trim(), assigneeRole: i.assigneeRole ?? 'HR', dueOffsetDays: Number(i.dueOffsetDays) || 0 }));
      return value === 'new'
        ? apiPost('/hr/checklists/templates', { kind, name, isActive, items: clean })
        : apiPatch(`/hr/checklists/templates/${(value as ChecklistTemplate).id}`, { name, isActive, items: clean });
    },
    onSuccess: () => { toast.success('양식을 저장했습니다.'); void qc.invalidateQueries({ queryKey: hrKeys.templates }); onClose(); },
    onError: onErr,
  });
  const set = (i: number, patch: Partial<TemplateItem>) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{value === 'new' ? '새 체크리스트 양식' : '양식 편집'}</DialogTitle>
          <DialogDescription>담당: 대상 직원 / 부서장(없으면 시작한 사람) / 인사 담당(시작한 사람). 마감은 기준일(입사일·퇴사일)에서 더하거나 뺀 일수입니다.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr_auto] sm:items-end">
          <Field label="종류" htmlFor="tpl-kind">
            <NativeSelect id="tpl-kind" value={kind} disabled={value !== 'new'} onChange={(e) => setKind(e.target.value as ChecklistKind)}>
              <option value="ONBOARDING">입사</option><option value="OFFBOARDING">퇴사</option>
            </NativeSelect>
          </Field>
          <Field label="양식 이름" htmlFor="tpl-name"><Input id="tpl-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="flex items-center gap-2 pb-2"><Switch id="tpl-active" checked={isActive} onCheckedChange={setIsActive} /><Label htmlFor="tpl-active">사용</Label></div>
        </div>
        <div className="space-y-2">
          {items.map((it, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input aria-label="할 일" placeholder="할 일" value={it.title} maxLength={200} onChange={(e) => set(i, { title: e.target.value })} className="flex-1" />
              <NativeSelect aria-label="담당" value={it.assigneeRole ?? 'HR'} onChange={(e) => set(i, { assigneeRole: e.target.value as AssigneeRole })} className="w-44">
                {Object.entries(ASSIGNEE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </NativeSelect>
              <Input aria-label="마감(기준일 +일)" type="number" min={-365} max={365} value={it.dueOffsetDays} onChange={(e) => set(i, { dueOffsetDays: Number(e.target.value) })} className="w-24" />
              <Button size="icon-sm" variant="ghost" aria-label="할 일 삭제" onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setItems((cur) => [...cur, { title: '', assigneeRole: 'HR', dueOffsetDays: 0 }])} disabled={items.length >= 50}><Plus /> 할 일 추가</Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>취소</Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!name.trim()}>저장</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 내 체크리스트 ─────────────

export function MyChecklistsView() {
  const me = useMe();
  const qc = useQueryClient();
  const items = useQuery({ queryKey: hrKeys.myItems, queryFn: () => apiGet<MyChecklistItem[]>('/hr/me/checklist-items') });
  const mine = useQuery({ queryKey: hrKeys.myChecklists, queryFn: () => apiGet<ChecklistDetail[]>('/hr/me/checklists') });
  const toggle = useMutation({
    mutationFn: (itemId: string) => apiPost(`/hr/checklists/items/${itemId}/toggle`, { done: true }),
    onSuccess: () => { toast.success('완료했습니다.'); void qc.invalidateQueries({ queryKey: ['hr'] }); },
    onError: onErr,
  });
  const now = today();
  return (
    <div className="space-y-8">
      <PageHeader title="내 체크리스트" description="입사·퇴사 체크리스트에서 내가 맡은 할 일과, 나를 대상으로 한 체크리스트입니다." />
      <section>
        <h2 className="mb-3 text-sm font-semibold">내 할 일 {items.data && <span className="text-muted-foreground tabular-nums">{items.data.length}</span>}</h2>
        {items.isLoading ? <LoadingRows rows={3} /> : items.error ? <ErrorState error={items.error} /> : !items.data?.length ? (
          <EmptyState icon={ClipboardCheck} title="맡은 할 일이 없습니다" />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {items.data.map((it) => (
              <li key={it.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <Checkbox id={`my-${it.id}`} checked={false} disabled={toggle.isPending} onCheckedChange={(v) => v === true && toggle.mutate(it.id)} aria-label={`${it.title} 완료`} />
                <label htmlFor={`my-${it.id}`} className="flex-1">
                  {it.title}
                  <span className="ml-2 text-xs text-muted-foreground">{it.checklist.subject.id === me.user.id ? '나' : it.checklist.subject.name} · {KIND_LABELS[it.checklist.kind]}</span>
                </label>
                <span className={`text-xs tabular-nums ${it.dueDate && it.dueDate < now ? 'font-medium text-danger' : 'text-muted-foreground'}`}>{it.dueDate ? `마감 ${it.dueDate}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!!mine.data?.length && (
        <section>
          <h2 className="mb-3 text-sm font-semibold">나의 입사·퇴사 체크리스트</h2>
          <div className="space-y-3">{mine.data.map((c) => <ChecklistCard key={c.id} c={c} />)}</div>
        </section>
      )}
    </div>
  );
}
