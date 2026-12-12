'use client';
import {
  GOAL_CYCLE_STATUSES, GOAL_CYCLE_STATUS_LABELS, GOAL_METRIC_LABELS, GOAL_METRIC_TYPES, OBJECTIVE_LEVEL_LABELS, OBJECTIVE_STATUSES, OBJECTIVE_STATUS_LABELS,
  OBJECTIVE_VISIBILITIES, OBJECTIVE_VISIBILITY_LABELS, type GoalCycleStatus, type GoalMetricType, type ObjectiveLevel, type ObjectiveStatus, type ObjectiveVisibility,
} from '@oogam/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { useDepartments } from '@/lib/directory';
import { validateCheckInValue } from './goal-utils';
import type { Cycle, KeyResult, Objective, ObjectiveDetail } from './types';

const onErr = (e: unknown) => toast.error((e as Error).message);

export function useInvalidateGoals() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['goals'] });
}

// ───────────── 주기 ─────────────
export function CycleFormDialog({ open, onOpenChange, cycle }: { open: boolean; onOpenChange: (o: boolean) => void; cycle?: Cycle | null }) {
  const invalidate = useInvalidateGoals();
  const [name, setName] = useState('');
  const [startDate, setStart] = useState('');
  const [endDate, setEnd] = useState('');
  const [status, setStatus] = useState<GoalCycleStatus>('PLANNING');
  useEffect(() => {
    if (!open) return;
    setName(cycle?.name ?? '');
    setStart(cycle?.startDate ?? '');
    setEnd(cycle?.endDate ?? '');
    setStatus(cycle?.status ?? 'PLANNING');
  }, [open, cycle]);
  const m = useMutation({
    mutationFn: () => {
      const body = { name, startDate, endDate, status };
      return cycle ? apiPatch<Cycle>(`/goals/cycles/${cycle.id}`, body) : apiPost<Cycle>('/goals/cycles', body);
    },
    onSuccess: () => {
      toast.success(cycle ? '주기를 저장했습니다.' : '주기를 만들었습니다.');
      invalidate();
      onOpenChange(false);
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{cycle ? '주기 수정' : '새 목표 주기'}</DialogTitle>
          <DialogDescription>예: 2027 Q1. 주기를 마감하면 소속 목표는 읽기 전용이 됩니다.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Field label="이름" htmlFor="cycle-name"><Input id="cycle-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="2027 Q1" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="시작일" htmlFor="cycle-start"><Input id="cycle-start" type="date" value={startDate} onChange={(e) => setStart(e.target.value)} required /></Field>
            <Field label="종료일" htmlFor="cycle-end"><Input id="cycle-end" type="date" value={endDate} onChange={(e) => setEnd(e.target.value)} required /></Field>
          </div>
          <Field label="상태" htmlFor="cycle-status">
            <NativeSelect id="cycle-status" value={status} onChange={(e) => setStatus(e.target.value as GoalCycleStatus)}>
              {GOAL_CYCLE_STATUSES.map((s) => <option key={s} value={s}>{GOAL_CYCLE_STATUS_LABELS[s]}</option>)}
            </NativeSelect>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" disabled={m.isPending}>{cycle ? '저장' : '만들기'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 마감된 주기의 미완료 목표를 다른 주기로 복사 */
export function CopyCycleDialog({ open, onOpenChange, source, cycles }: { open: boolean; onOpenChange: (o: boolean) => void; source: Cycle; cycles: Cycle[] }) {
  const invalidate = useInvalidateGoals();
  const targets = cycles.filter((c) => c.id !== source.id && c.status !== 'CLOSED');
  const [target, setTarget] = useState('');
  useEffect(() => { if (open) setTarget(targets[0]?.id ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = useMutation({
    mutationFn: () => apiPost<{ copied: number; skipped: number }>(`/goals/cycles/${source.id}/copy`, { targetCycleId: target }),
    onSuccess: (r) => {
      toast.success(`목표 ${r.copied}개를 복사했습니다.${r.skipped ? ` (이미 복사된 ${r.skipped}개 제외)` : ''}`);
      invalidate();
      onOpenChange(false);
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>다음 분기로 복사</DialogTitle>
          <DialogDescription>
            「{source.name}」의 미완료 목표와 완료되지 않은 핵심 결과를 복사합니다. 숫자형 핵심 결과는 마지막 값을 새 시작 값으로 이어 받습니다.
            목표 관리 권한이 없으면 본인이 담당한 목표만 복사됩니다.
          </DialogDescription>
        </DialogHeader>
        {targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">복사할 수 있는 주기(계획·진행 중)가 없습니다. 먼저 새 주기를 만드세요.</p>
        ) : (
          <Field label="대상 주기" htmlFor="copy-target">
            <NativeSelect id="copy-target" value={target} onChange={(e) => setTarget(e.target.value)}>
              {targets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </Field>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button disabled={!target || m.isPending} onClick={() => m.mutate()}>복사</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 목표 ─────────────
/** 같은 주기에서 정렬할 수 있는 상위 목표 후보 (수준이 같거나 높은 목표) */
function useParentOptions(cycleId: string, level: ObjectiveLevel, excludeId?: string) {
  const q = useQuery({ queryKey: ['goals', 'objectives', { cycleId }], queryFn: () => apiGet<Objective[]>('/goals/objectives', { cycleId }), enabled: !!cycleId });
  const rank: Record<ObjectiveLevel, number> = { COMPANY: 0, TEAM: 1, PERSONAL: 2 };
  return (q.data ?? []).filter((o) => o.id !== excludeId && rank[o.level] <= rank[level]);
}

export function ObjectiveFormDialog({
  open, onOpenChange, cycleId, objective, defaultLevel = 'PERSONAL', defaultParentId, onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  cycleId: string;
  objective?: ObjectiveDetail | null;
  defaultLevel?: ObjectiveLevel;
  defaultParentId?: string | null;
  onSaved?: (o: ObjectiveDetail) => void;
}) {
  const me = useMe();
  const can = useCan();
  const admin = can('goals.manage');
  const isManager = ['OWNER', 'EXECUTIVE', 'MANAGER'].includes(me.role.key);
  const invalidate = useInvalidateGoals();
  const depts = useDepartments();
  const [level, setLevel] = useState<ObjectiveLevel>(defaultLevel);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<ObjectiveVisibility>('PUBLIC');
  const [parentId, setParentId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [ownerId, setOwnerId] = useState<string[]>([]);
  const [status, setStatus] = useState<'' | ObjectiveStatus>('');
  const parents = useParentOptions(cycleId, level, objective?.id);
  useEffect(() => {
    if (!open) return;
    setLevel(objective?.level ?? defaultLevel);
    setTitle(objective?.title ?? '');
    setDescription(objective?.description ?? '');
    setVisibility(objective?.visibility ?? 'PUBLIC');
    setParentId(objective?.parentId ?? defaultParentId ?? '');
    setDepartmentId(objective?.departmentId ?? me.department?.id ?? '');
    setOwnerId(objective ? [objective.ownerId] : []);
    setStatus(objective?.statusManual ? objective.status : '');
  }, [open, objective, defaultLevel, defaultParentId, me.department?.id]);

  const levels: ObjectiveLevel[] = (['COMPANY', 'TEAM', 'PERSONAL'] as const).filter((l) => l === 'PERSONAL' || (l === 'TEAM' && (admin || isManager)) || (l === 'COMPANY' && admin));
  const m = useMutation({
    mutationFn: () => {
      if (objective) {
        return apiPatch<ObjectiveDetail>(`/goals/objectives/${objective.id}`, {
          title, description, visibility, parentId: parentId || null, status: status || null,
          ...(ownerId[0] && ownerId[0] !== objective.ownerId ? { ownerId: ownerId[0] } : {}),
        });
      }
      return apiPost<ObjectiveDetail>('/goals/objectives', {
        cycleId, level, title, description, visibility, parentId: parentId || null,
        ...(level === 'TEAM' && departmentId ? { departmentId } : {}),
        ...(ownerId[0] ? { ownerId: ownerId[0] } : {}),
      });
    },
    onSuccess: (o) => {
      toast.success(objective ? '목표를 저장했습니다.' : '목표를 만들었습니다.');
      invalidate();
      onOpenChange(false);
      onSaved?.(o);
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{objective ? '목표 수정' : '새 목표'}</DialogTitle>
          <DialogDescription>목표(Objective)는 이루고 싶은 방향을, 핵심 결과(KR)는 달성 여부를 잴 수 있는 숫자를 적습니다.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="수준" htmlFor="obj-level">
              <NativeSelect id="obj-level" value={level} disabled={!!objective} onChange={(e) => { setLevel(e.target.value as ObjectiveLevel); setParentId(''); }}>
                {(objective ? [objective.level] : levels).map((l) => <option key={l} value={l}>{OBJECTIVE_LEVEL_LABELS[l]} 목표</option>)}
              </NativeSelect>
            </Field>
            <Field label="공개 범위" htmlFor="obj-vis">
              <NativeSelect id="obj-vis" value={visibility} onChange={(e) => setVisibility(e.target.value as ObjectiveVisibility)}>
                {OBJECTIVE_VISIBILITIES.map((v) => <option key={v} value={v}>{OBJECTIVE_VISIBILITY_LABELS[v]}</option>)}
              </NativeSelect>
            </Field>
            {level === 'TEAM' && !objective ? (
              <Field label="부서" htmlFor="obj-dept">
                <NativeSelect id="obj-dept" value={departmentId} disabled={!admin} onChange={(e) => setDepartmentId(e.target.value)}>
                  <option value="">부서 선택</option>
                  {(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </NativeSelect>
              </Field>
            ) : objective ? (
              <Field label="상태" htmlFor="obj-status" hint="비워 두면 진행률·자신감으로 자동 계산">
                <NativeSelect id="obj-status" value={status} onChange={(e) => setStatus(e.target.value as '' | ObjectiveStatus)}>
                  <option value="">자동</option>
                  {OBJECTIVE_STATUSES.map((s) => <option key={s} value={s}>{OBJECTIVE_STATUS_LABELS[s]}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
          </div>
          <Field label="목표" htmlFor="obj-title"><Input id="obj-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="예: 고객이 사랑하는 서비스 만들기" /></Field>
          <Field label="설명 (선택)" htmlFor="obj-desc"><Textarea id="obj-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={5000} /></Field>
          <Field label="상위 목표 (정렬)" htmlFor="obj-parent" hint="회사 → 팀 → 개인 순서로 정렬합니다.">
            <NativeSelect id="obj-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">없음</option>
              {parents.map((p) => <option key={p.id} value={p.id}>[{OBJECTIVE_LEVEL_LABELS[p.level]}] {p.title}</option>)}
            </NativeSelect>
          </Field>
          {(admin || (level === 'TEAM' && isManager)) && (
            <Field label="담당자" hint="비워 두면 본인">
              <UserPicker value={ownerId} onChange={setOwnerId} multiple={false} placeholder="담당자 선택" />
            </Field>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" disabled={m.isPending || !title.trim()}>{objective ? '저장' : '만들기'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 핵심 결과 ─────────────
export function KeyResultFormDialog({ open, onOpenChange, objectiveId, kr, canChangeOwner }: { open: boolean; onOpenChange: (o: boolean) => void; objectiveId: string; kr?: KeyResult | null; canChangeOwner: boolean }) {
  const invalidate = useInvalidateGoals();
  const [title, setTitle] = useState('');
  const [metricType, setMetric] = useState<GoalMetricType>('NUMBER');
  const [startValue, setStart] = useState('0');
  const [targetValue, setTarget] = useState('100');
  const [unit, setUnit] = useState('');
  const [weight, setWeight] = useState('1');
  const [dueDate, setDue] = useState('');
  const [ownerId, setOwnerId] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setTitle(kr?.title ?? '');
    setMetric(kr?.metricType ?? 'NUMBER');
    setStart(kr ? String(Number(kr.startValue)) : '0');
    setTarget(kr ? String(Number(kr.targetValue)) : '100');
    setUnit(kr?.unit ?? '');
    setWeight(String(kr?.weight ?? 1));
    setDue(kr?.dueDate ?? '');
    setOwnerId(kr ? [kr.ownerId] : []);
  }, [open, kr]);
  const numeric = metricType === 'NUMBER' || metricType === 'PERCENT' || metricType === 'CURRENCY';
  const m = useMutation({
    mutationFn: () => {
      const body = {
        title, metricType, unit: unit || null, weight: Number(weight) || 0, dueDate: dueDate || null,
        ...(numeric ? { startValue, targetValue } : metricType === 'MILESTONE' ? { targetValue } : {}),
        ...(ownerId[0] && ownerId[0] !== kr?.ownerId ? { ownerId: ownerId[0] } : {}),
      };
      return kr ? apiPatch(`/goals/key-results/${kr.id}`, body) : apiPost(`/goals/objectives/${objectiveId}/key-results`, body);
    },
    onSuccess: () => {
      toast.success(kr ? '핵심 결과를 저장했습니다.' : '핵심 결과를 추가했습니다.');
      invalidate();
      onOpenChange(false);
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{kr ? '핵심 결과 수정' : '핵심 결과 추가'}</DialogTitle>
          <DialogDescription>목표가 시작 값보다 작으면(예: 이탈률 40% → 20%) 줄어드는 목표로 계산합니다.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Field label="핵심 결과" htmlFor="kr-title"><Input id="kr-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="예: 월간 활성 사용자 1만 명" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="측정 방식" htmlFor="kr-metric">
              <NativeSelect id="kr-metric" value={metricType} onChange={(e) => setMetric(e.target.value as GoalMetricType)}>
                {GOAL_METRIC_TYPES.map((t) => <option key={t} value={t}>{GOAL_METRIC_LABELS[t]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="가중치" htmlFor="kr-weight" hint="목표 진행률 가중 평균">
              <Input id="kr-weight" type="number" min={0} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} />
            </Field>
          </div>
          {numeric && (
            <div className="grid grid-cols-3 gap-3">
              <Field label="시작 값" htmlFor="kr-start"><Input id="kr-start" inputMode="decimal" value={startValue} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label="목표 값" htmlFor="kr-target"><Input id="kr-target" inputMode="decimal" value={targetValue} onChange={(e) => setTarget(e.target.value)} /></Field>
              <Field label="단위" htmlFor="kr-unit"><Input id="kr-unit" value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={20} placeholder={metricType === 'CURRENCY' ? '원' : metricType === 'PERCENT' ? '%' : '명'} /></Field>
            </div>
          )}
          {metricType === 'MILESTONE' && (
            <Field label="전체 단계 수" htmlFor="kr-steps"><Input id="kr-steps" type="number" min={1} value={targetValue} onChange={(e) => setTarget(e.target.value)} /></Field>
          )}
          {metricType === 'LINKED_TASKS' && <p className="text-xs text-muted-foreground">저장한 뒤 목표 화면에서 업무·프로젝트를 연결하면 완료 비율로 진행률이 자동 계산됩니다.</p>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="기한 (선택)" htmlFor="kr-due"><Input id="kr-due" type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} /></Field>
            {canChangeOwner && (
              <Field label="담당자" hint="비워 두면 목표 담당자">
                <UserPicker value={ownerId} onChange={setOwnerId} multiple={false} placeholder="담당자 선택" />
              </Field>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" disabled={m.isPending || !title.trim()}>{kr ? '저장' : '추가'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── 체크인 ─────────────
export function CheckInForm({ kr, onDone }: { kr: KeyResult; onDone?: () => void }) {
  const invalidate = useInvalidateGoals();
  const [value, setValue] = useState(kr.metricType === 'BOOLEAN' ? (Number(kr.currentValue) ? '1' : '0') : String(Number(kr.currentValue)));
  const [confidence, setConfidence] = useState(kr.lastConfidence ?? 7);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => apiPost(`/goals/key-results/${kr.id}/check-ins`, {
      ...(kr.metricType === 'LINKED_TASKS' ? {} : { value: value.replace(/,/g, '').trim() }), confidence, comment: comment || null,
    }),
    onSuccess: () => {
      toast.success('체크인을 기록했습니다.');
      setComment('');
      invalidate();
      onDone?.();
    },
    onError: onErr,
  });
  const submit = () => {
    const err = validateCheckInValue(kr.metricType, value);
    setError(err);
    if (!err) m.mutate();
  };
  return (
    <form className="space-y-3 rounded-lg border border-border bg-muted/30 p-3" onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label={`${kr.title} 체크인`}>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        {kr.metricType === 'LINKED_TASKS' ? (
          <p className="self-end text-xs text-muted-foreground">연결된 업무 완료율로 자동 계산됩니다.</p>
        ) : kr.metricType === 'BOOLEAN' ? (
          <Field label="달성 여부" htmlFor={`ci-v-${kr.id}`}>
            <NativeSelect id={`ci-v-${kr.id}`} value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="0">미달성</option>
              <option value="1">달성</option>
            </NativeSelect>
          </Field>
        ) : (
          <Field label={kr.metricType === 'MILESTONE' ? '완료한 단계 수' : `현재 값${kr.unit ? ` (${kr.unit})` : ''}`} htmlFor={`ci-v-${kr.id}`} error={error ?? undefined}>
            <Input id={`ci-v-${kr.id}`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
        )}
        <Field label={`자신감 ${confidence}/10`} htmlFor={`ci-c-${kr.id}`}>
          <input id={`ci-c-${kr.id}`} type="range" min={1} max={10} step={1} value={confidence} onChange={(e) => setConfidence(Number(e.target.value))} className="w-full accent-foreground" />
        </Field>
      </div>
      <Field label="코멘트 (선택)" htmlFor={`ci-m-${kr.id}`}><Textarea id={`ci-m-${kr.id}`} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder="이번 주 진척, 막힌 점" /></Field>
      <div className="flex justify-end gap-2">
        {onDone && <Button type="button" size="sm" variant="ghost" onClick={onDone}>닫기</Button>}
        <Button type="submit" size="sm" disabled={m.isPending}>체크인 기록</Button>
      </div>
    </form>
  );
}
