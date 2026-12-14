'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Checkbox, Switch } from '@/components/ui/misc';
import { apiGet, apiPost } from '@/lib/api';
import { useDepartments } from '@/lib/directory';
import { cn } from '@/lib/utils';
import { CYCLE_TYPE_LABELS } from './review-utils';
import type { Cycle, CycleType, ReviewTemplate } from './types';

const STEPS = ['기본 정보', '양식·단계', '마감일', '대상자'] as const;

/** 평가 주기 만들기 마법사: 기본 정보 → 양식·단계 → 마감일 → 대상자(자동 생성) */
export function CycleWizard() {
  const router = useRouter();
  const templates = useQuery({ queryKey: ['reviews', 'templates'], queryFn: () => apiGet<ReviewTemplate[]>('/reviews/templates') });
  const depts = useDepartments();
  const [step, setStep] = useState(0);
  const [f, setF] = useState({
    name: '', type: 'QUARTERLY' as CycleType, periodStart: '', periodEnd: '', templateId: '',
    peerEnabled: true, calibrationEnabled: true, showPeerTextWhenFew: false,
    selfDueDate: '', peerDueDate: '', managerDueDate: '', calibrationDueDate: '',
  });
  const [deptIds, setDeptIds] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>(['ACTIVE']);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const create = useMutation({
    mutationFn: async () => {
      const nul = (s: string) => s || null;
      const cycle = await apiPost<Cycle>('/reviews/cycles', {
        name: f.name, type: f.type, periodStart: f.periodStart, periodEnd: f.periodEnd, templateId: f.templateId || null,
        peerEnabled: f.peerEnabled, calibrationEnabled: f.calibrationEnabled, showPeerTextWhenFew: f.showPeerTextWhenFew,
        selfDueDate: nul(f.selfDueDate), peerDueDate: f.peerEnabled ? nul(f.peerDueDate) : null,
        managerDueDate: nul(f.managerDueDate), calibrationDueDate: f.calibrationEnabled ? nul(f.calibrationDueDate) : null,
      });
      const gen = await apiPost<{ added: number }>(`/reviews/cycles/${cycle.id}/participants/generate`, { departmentIds: deptIds, employmentStatuses: statuses });
      return { cycle, gen };
    },
    onSuccess: ({ cycle, gen }) => {
      toast.success(`평가 주기를 만들었습니다. 대상자 ${gen.added}명`);
      router.push(`/admin/reviews/cycles/${cycle.id}`);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const canNext = step === 0 ? !!f.name.trim() && !!f.periodStart && !!f.periodEnd && f.periodStart <= f.periodEnd : step === 3 ? statuses.length > 0 : true;

  return (
    <Card className="space-y-6 p-5">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="단계">
        {STEPS.map((s, i) => (
          <li key={s} className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1', i === step ? 'border-foreground font-medium' : 'border-border text-muted-foreground')} aria-current={i === step ? 'step' : undefined}>
            <span className="tabular-nums">{i + 1}</span>{s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="주기 이름" htmlFor="rc-name"><Input id="rc-name" value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={200} placeholder="2026 하반기 정기 평가" required /></Field>
          <Field label="유형" htmlFor="rc-type">
            <NativeSelect id="rc-type" value={f.type} onChange={(e) => set('type', e.target.value as CycleType)}>
              {(Object.keys(CYCLE_TYPE_LABELS) as CycleType[]).map((t) => <option key={t} value={t}>{CYCLE_TYPE_LABELS[t]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="평가 기간 시작" htmlFor="rc-start" hint="이 기간의 목표(OKR) 결과가 평가서에 표시됩니다."><Input id="rc-start" type="date" value={f.periodStart} onChange={(e) => set('periodStart', e.target.value)} /></Field>
          <Field label="평가 기간 종료" htmlFor="rc-end"><Input id="rc-end" type="date" value={f.periodEnd} onChange={(e) => set('periodEnd', e.target.value)} /></Field>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <Field label="평가 양식" htmlFor="rc-template" hint="주기를 만들 때 양식을 복사해 두므로, 이후 양식을 고쳐도 진행 중인 평가는 바뀌지 않습니다.">
            <NativeSelect id="rc-template" value={f.templateId} onChange={(e) => set('templateId', e.target.value)}>
              <option value="">기본 평가 양식</option>
              {(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </NativeSelect>
          </Field>
          <ToggleRow label="동료 평가" hint="피평가자·매니저가 동료 1~5명을 지명하고 매니저가 승인합니다." checked={f.peerEnabled} onChange={(v) => set('peerEnabled', v)} />
          {f.peerEnabled && (
            <ToggleRow label="동료 응답이 3명 미만이어도 서술 의견 공개" hint="켜면 작성자 표시 없이 서술형 의견만 보여 줍니다. 등급 평균은 3명 이상일 때만 공개됩니다." checked={f.showPeerTextWhenFew} onChange={(v) => set('showPeerTextWhenFew', v)} />
          )}
          <ToggleRow label="보정(캘리브레이션)" hint="결과 공개 전 경영진이 부서별 등급 분포를 보고 최종 등급을 조정합니다." checked={f.calibrationEnabled} onChange={(v) => set('calibrationEnabled', v)} />
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="자기 평가 마감" htmlFor="rc-d-self"><Input id="rc-d-self" type="date" value={f.selfDueDate} onChange={(e) => set('selfDueDate', e.target.value)} /></Field>
          {f.peerEnabled && <Field label="동료 평가 마감" htmlFor="rc-d-peer"><Input id="rc-d-peer" type="date" value={f.peerDueDate} onChange={(e) => set('peerDueDate', e.target.value)} /></Field>}
          <Field label="매니저 평가 마감" htmlFor="rc-d-mgr"><Input id="rc-d-mgr" type="date" value={f.managerDueDate} onChange={(e) => set('managerDueDate', e.target.value)} /></Field>
          {f.calibrationEnabled && <Field label="보정 마감" htmlFor="rc-d-cal"><Input id="rc-d-cal" type="date" value={f.calibrationDueDate} onChange={(e) => set('calibrationDueDate', e.target.value)} /></Field>}
          <p className="text-xs text-muted-foreground sm:col-span-2">마감 2일 전 아침에 미제출자에게 한 번 알림이 갑니다. 단계 전환은 진행 현황 화면에서 직접 합니다.</p>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-medium">부서 (선택하지 않으면 전 부서)</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {(depts.data ?? []).map((d) => (
                <label key={d.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={deptIds.includes(d.id)} onCheckedChange={(c) => setDeptIds((x) => (c ? [...x, d.id] : x.filter((y) => y !== d.id)))} aria-label={d.name} />
                  {d.name}
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">재직 상태</p>
            <div className="flex gap-4">
              {[['ACTIVE', '재직'], ['ON_LEAVE', '휴직']].map(([k, l]) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={statuses.includes(k)} onCheckedChange={(c) => setStatuses((x) => (c ? [...x, k] : x.filter((y) => y !== k)))} aria-label={l} />
                  {l}
                </label>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">게스트 계정은 제외됩니다. 각 대상자의 매니저는 소속 부서의 부서장(본인이 부서장이면 상위 부서장)으로 정해지며, 진행 현황에서 바꿀 수 있습니다.</p>
        </div>
      )}

      <div className="flex justify-between border-t border-border pt-4">
        <Button variant="outline" disabled={step === 0} onClick={() => setStep((s) => s - 1)}><ArrowLeft />이전</Button>
        {step < STEPS.length - 1
          ? <Button disabled={!canNext} onClick={() => setStep((s) => s + 1)}>다음<ArrowRight /></Button>
          : <Button disabled={!canNext} loading={create.isPending} onClick={() => create.mutate()}><Check />주기 만들기</Button>}
      </div>
    </Card>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4 rounded-md border border-border p-3">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}
