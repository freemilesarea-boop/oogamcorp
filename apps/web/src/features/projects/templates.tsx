'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Milestone, WorkTemplate } from './types';

function useTemplates(kind: 'TASK' | 'PROJECT', enabled: boolean) {
  return useQuery({
    queryKey: ['work-templates', kind],
    queryFn: () => apiGet<WorkTemplate[]>('/projects/templates', { kind }),
    enabled,
  });
}

function TemplateList({ items, selected, onSelect, summary }: { items: WorkTemplate[]; selected: string; onSelect: (id: string) => void; summary: (t: WorkTemplate) => string }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/projects/templates/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-templates'] }); toast.success('템플릿을 삭제했습니다.'); },
    onError: (e) => toast.error((e as Error).message),
  });
  if (!items.length) return <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">저장된 템플릿이 없습니다.</p>;
  return (
    <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-md border border-border" role="listbox" aria-label="템플릿 목록">
      {items.map((t) => (
        <li key={t.id} role="option" aria-selected={selected === t.id} className={cn('flex items-center gap-2 px-3 py-2 text-sm', selected === t.id && 'bg-muted')}>
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onSelect(t.id)}>
            <span className="block truncate font-medium">{t.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{summary(t)} · {t.createdBy?.name ?? '알 수 없음'}</span>
          </button>
          {t.canDelete && (
            <button type="button" aria-label={`${t.name} 템플릿 삭제`} onClick={() => { if (confirm(`"${t.name}" 템플릿을 삭제할까요?`)) remove.mutate(t.id); }}>
              <Trash2 className="size-3.5 text-muted-foreground" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** 업무 템플릿으로 프로젝트 안에 업무 추가 */
export function TaskTemplateDialog({ open, onOpenChange, projectId, milestones }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; milestones: Milestone[] }) {
  const qc = useQueryClient();
  const list = useTemplates('TASK', open);
  const [selected, setSelected] = useState('');
  const [baseDate, setBaseDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [milestoneId, setMilestoneId] = useState('');
  const apply = useMutation({
    mutationFn: () => apiPost(`/projects/templates/${selected}/apply`, { projectId, baseDate, milestoneId: milestoneId || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['projects', projectId] });
      toast.success('템플릿으로 업무를 만들었습니다.');
      onOpenChange(false);
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>템플릿에서 업무 추가</DialogTitle>
          <DialogDescription>업무 상세의 &lsquo;템플릿으로 저장&rsquo; 으로 만든 템플릿을 사용합니다. 시작일은 기준일, 마감일은 기준일에서 템플릿의 기간만큼 뒤로 정해집니다.</DialogDescription>
        </DialogHeader>
        {list.error ? <ErrorState error={list.error} /> : list.isLoading ? <LoadingRows rows={3} /> : (
          <TemplateList items={list.data ?? []} selected={selected} onSelect={setSelected}
            summary={(t) => `${t.content.title ?? ''}${t.content.dueOffsetDays != null ? ` · 기간 ${t.content.dueOffsetDays}일` : ''}${t.content.subtasks?.length ? ` · 하위 ${t.content.subtasks.length}` : ''}`} />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="기준일" htmlFor="tpl-base"><Input id="tpl-base" type="date" value={baseDate} onChange={(e) => setBaseDate(e.target.value)} /></Field>
          <Field label="마일스톤" htmlFor="tpl-ms">
            <NativeSelect id="tpl-ms" value={milestoneId} onChange={(e) => setMilestoneId(e.target.value)}>
              <option value="">없음</option>
              {milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button disabled={!selected || !baseDate} loading={apply.isPending} onClick={() => apply.mutate()}>업무 만들기</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 프로젝트 템플릿으로 새 프로젝트 만들기 */
export function ProjectFromTemplateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const list = useTemplates('PROJECT', open);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [startDate, setStartDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string }>(`/projects/templates/${selected}/create-project`, { name: name.trim(), key: key.trim() || undefined, startDate }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      toast.success('템플릿으로 프로젝트를 만들었습니다.');
      onOpenChange(false);
      router.push(`/admin/projects/${p.id}`);
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const keyInvalid = !!key && !/^[A-Z][A-Z0-9]{1,9}$/.test(key);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>템플릿으로 새 프로젝트</DialogTitle>
          <DialogDescription>템플릿의 마일스톤·업무·선행 관계를 복사하고, 모든 날짜를 시작일 기준으로 옮깁니다. 담당자는 복사하지 않습니다.</DialogDescription>
        </DialogHeader>
        {list.error ? <ErrorState error={list.error} /> : list.isLoading ? <LoadingRows rows={3} /> : (
          <TemplateList items={list.data ?? []} selected={selected} onSelect={(id) => { setSelected(id); if (!name) setName(list.data?.find((t) => t.id === id)?.name ?? ''); }}
            summary={(t) => `마일스톤 ${t.content.milestones?.length ?? 0} · 업무 ${t.content.tasks?.length ?? 0}${t.content.durationDays != null ? ` · ${t.content.durationDays + 1}일` : ''}`} />
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="프로젝트명" htmlFor="tplp-name"><Input id="tplp-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="프로젝트 키 (선택)" htmlFor="tplp-key" error={keyInvalid ? '영문 대문자로 시작하는 2~10자' : undefined}><Input id="tplp-key" value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} placeholder="자동" /></Field>
          <Field label="시작일" htmlFor="tplp-start"><Input id="tplp-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button disabled={!selected || !name.trim() || !startDate || keyInvalid} loading={create.isPending} onClick={() => create.mutate()}>만들기</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 현재 프로젝트를 프로젝트 템플릿으로 저장 */
export function useSaveProjectTemplate(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => apiPost(`/projects/templates/from-project/${projectId}`, { name }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-templates'] }); toast.success('프로젝트 템플릿으로 저장했습니다.'); },
    onError: (e) => toast.error((e as Error).message),
  });
}
