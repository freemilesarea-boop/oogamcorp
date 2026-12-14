'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, FlaskConical, Plus, Trash2, XCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS, CONDITION_OP_LABELS, opsForType, PRIORITY_LABELS, ROLE_KEYS, triggerDef, validateRule, WEEKDAY_LABELS,
  type AutomationAction, type AutomationActionType, type AutomationCondition, type AutomationField, type ConditionOp,
} from '@oogam/shared';
import { UserPicker } from '@/components/admin/user-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/misc';
import { apiGet, apiPatch, apiPost, type Paginated } from '@/lib/api';
import { useDepartments } from '@/lib/directory';
import {
  changeTrigger, emptyAction, insertPlaceholder, moveItem, needsValue, newCondition, previewTemplate, toPayload, userFields, type RuleDraft,
} from './automation-utils';
import type { AutomationMeta, AutomationRule, DryRunResult } from './types';

const ROLE_LABELS: Record<string, string> = { OWNER: '대표', EXECUTIVE: '임원', MANAGER: '매니저', EMPLOYEE: '직원', GUEST: '게스트' };

/** 템플릿 입력 + {{항목}} 넣기 */
function TemplateInput({ value, onChange, fields, multiline, placeholder, label, testId, triggerType }: {
  value: string; onChange: (v: string) => void; fields: AutomationField[]; multiline?: boolean; placeholder?: string; label: string; testId?: string; triggerType: string;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const insert = (key: string) => {
    if (!key) return;
    const el = ref.current;
    const r = insertPlaceholder(value, key, el?.selectionStart, el?.selectionEnd);
    onChange(r.text);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.cursor, r.cursor); });
  };
  const preview = value.includes('{{') ? previewTemplate(value, triggerType) : '';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <NativeSelect className="h-7 w-auto text-xs" value="" onChange={(e) => insert(e.target.value)} aria-label={`${label}에 항목 넣기`}>
          <option value="">+ 항목 넣기</option>
          {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          <option value="today">오늘 날짜</option>
        </NativeSelect>
      </div>
      {multiline
        ? <Textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={3} data-testid={testId} aria-label={label} />
        : <Input ref={ref} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} aria-label={label} />}
      {preview && <p className="text-xs text-muted-foreground">예시: {preview}</p>}
    </div>
  );
}

function CheckList({ options, value, onChange, name }: { options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; name: string }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label={name}>
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-1.5 text-sm">
          <Checkbox checked={value.includes(o.value)} onCheckedChange={(c) => onChange(c ? [...value, o.value] : value.filter((v) => v !== o.value))} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function ConditionRow({ c, fields, onChange, onRemove, index }: { c: AutomationCondition; fields: AutomationField[]; onChange: (c: AutomationCondition) => void; onRemove: () => void; index: number }) {
  const field = fields.find((f) => f.key === c.field) ?? fields[0];
  const ops = field ? opsForType(field.type) : [];
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`condition-${index}`}>
      <NativeSelect className="w-44" value={c.field} aria-label="조건 항목" onChange={(e) => {
        const f = fields.find((x) => x.key === e.target.value)!;
        onChange({ field: f.key, op: opsForType(f.type)[0], value: f.type === 'enum' && f.options ? Object.keys(f.options)[0] : f.type === 'boolean' ? true : '' });
      }}>
        {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
      </NativeSelect>
      <NativeSelect className="w-40" value={c.op} aria-label="비교" onChange={(e) => onChange({ ...c, op: e.target.value as ConditionOp })}>
        {ops.map((o) => <option key={o} value={o}>{CONDITION_OP_LABELS[o]}</option>)}
      </NativeSelect>
      {needsValue(c.op) && field && (
        field.type === 'enum' && field.options ? (
          <NativeSelect className="w-40" value={String(c.value ?? '')} aria-label="비교 값" onChange={(e) => onChange({ ...c, value: e.target.value })}>
            {Object.entries(field.options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </NativeSelect>
        ) : field.type === 'boolean' ? (
          <NativeSelect className="w-28" value={String(c.value)} aria-label="비교 값" onChange={(e) => onChange({ ...c, value: e.target.value === 'true' })}>
            <option value="true">예</option><option value="false">아니요</option>
          </NativeSelect>
        ) : (
          <Input className="w-48" value={String(c.value ?? '')} aria-label="비교 값"
            type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
            placeholder={field.type === 'users' || field.type === 'user' ? '사용자 ID' : '값'}
            onChange={(e) => onChange({ ...c, value: field.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value })} />
        )
      )}
      <Button type="button" size="icon" variant="ghost" onClick={onRemove} aria-label="조건 삭제"><Trash2 /></Button>
    </div>
  );
}

function ActionEditor({ a, onChange, triggerType, index }: { a: AutomationAction; onChange: (a: AutomationAction) => void; triggerType: string; index: number }) {
  const def = triggerDef(triggerType);
  const fields = def?.fields ?? [];
  const uFields = userFields(triggerType).map((f) => ({ value: f.key, label: f.label }));
  const singleUserFields = userFields(triggerType, false);
  const { data: departments = [] } = useDepartments();
  const projects = useQuery({ queryKey: ['automations', 'projects'], queryFn: () => apiGet<Paginated<{ id: string; name: string }>>('/projects', { pageSize: 100 }), enabled: a.type === 'create_task', staleTime: 60_000 });
  const rooms = useQuery({ queryKey: ['automations', 'rooms'], queryFn: () => apiGet<{ id: string; type: string; name: string }[]>('/messenger/rooms'), enabled: a.type === 'post_message', staleTime: 60_000 });
  const tid = (k: string) => `action-${index}-${k}`;

  switch (a.type) {
    case 'notify': {
      const r = a.recipients;
      return (
        <div className="space-y-3">
          <Field label="받는 사람 (지정한 사람)"><UserPicker value={r.users ?? []} onChange={(users) => onChange({ ...a, recipients: { ...r, users } })} /></Field>
          <div className="space-y-1.5"><Label>역할</Label><CheckList name="받는 역할" options={ROLE_KEYS.map((k) => ({ value: k, label: ROLE_LABELS[k] }))} value={r.roles ?? []} onChange={(roles) => onChange({ ...a, recipients: { ...r, roles } })} /></div>
          {departments.length > 0 && <div className="space-y-1.5"><Label>부서</Label><CheckList name="받는 부서" options={departments.map((d) => ({ value: d.id, label: d.name }))} value={r.departments ?? []} onChange={(ds) => onChange({ ...a, recipients: { ...r, departments: ds } })} /></div>}
          <div className="space-y-1.5">
            <Label>사건 관련자</Label>
            <CheckList name="사건 관련자" options={[{ value: '__actor', label: '사건을 일으킨 사람' }, ...uFields]} value={[...(r.actor ? ['__actor'] : []), ...(r.fields ?? [])]}
              onChange={(v) => onChange({ ...a, recipients: { ...r, actor: v.includes('__actor'), fields: v.filter((x) => x !== '__actor') } })} />
          </div>
          <TemplateInput label="알림 제목" value={a.title} onChange={(title) => onChange({ ...a, title })} fields={fields} triggerType={triggerType} testId={tid('title')} />
          <TemplateInput label="알림 내용" multiline value={a.body ?? ''} onChange={(body) => onChange({ ...a, body })} fields={fields} triggerType={triggerType} />
          <Field label="링크 (선택)" hint="/admin 으로 시작하는 내부 주소. 비우면 업무·프로젝트 사건은 그 화면으로 연결합니다."><Input value={a.link ?? ''} onChange={(e) => onChange({ ...a, link: e.target.value || undefined })} placeholder="/admin/..." /></Field>
        </div>
      );
    }
    case 'create_task': {
      const as = a.assignee ?? { mode: 'none' as const };
      return (
        <div className="space-y-3">
          <Field label="프로젝트">
            <NativeSelect value={a.projectId ?? ''} onChange={(e) => onChange({ ...a, projectId: e.target.value || null })} data-testid={tid('project')}>
              <option value="">개인 업무 (프로젝트 없음)</option>
              {projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </Field>
          <TemplateInput label="업무 제목" value={a.title} onChange={(title) => onChange({ ...a, title })} fields={fields} triggerType={triggerType} testId={tid('title')} />
          <TemplateInput label="업무 설명" multiline value={a.description ?? ''} onChange={(description) => onChange({ ...a, description })} fields={fields} triggerType={triggerType} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="담당자">
              <NativeSelect value={as.mode} onChange={(e) => onChange({ ...a, assignee: { mode: e.target.value as 'none' } })}>
                <option value="none">지정 안 함</option><option value="owner">규칙 소유자</option><option value="actor">사건을 일으킨 사람</option>
                <option value="user">특정 사용자</option>{uFields.length > 0 && <option value="field">사건의 사용자 항목</option>}
              </NativeSelect>
            </Field>
            <Field label="마감일 (며칠 뒤)"><Input type="number" min={0} max={365} value={a.dueOffsetDays ?? ''} placeholder="없음" onChange={(e) => onChange({ ...a, dueOffsetDays: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="우선순위">
              <NativeSelect value={a.priority ?? ''} onChange={(e) => onChange({ ...a, priority: e.target.value || undefined })}>
                <option value="">기본</option>{Object.entries(PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </NativeSelect>
            </Field>
          </div>
          {as.mode === 'user' && <UserPicker multiple={false} value={as.userId ? [as.userId] : []} onChange={(ids) => onChange({ ...a, assignee: { mode: 'user', userId: ids[0] } })} />}
          {as.mode === 'field' && (
            <NativeSelect value={as.field ?? ''} onChange={(e) => onChange({ ...a, assignee: { mode: 'field', field: e.target.value } })} aria-label="담당자 항목">
              <option value="">항목 선택</option>{uFields.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </NativeSelect>
          )}
        </div>
      );
    }
    case 'create_project':
      return (
        <div className="space-y-3">
          <TemplateInput label="프로젝트 이름" value={a.name} onChange={(name) => onChange({ ...a, name })} fields={fields} triggerType={triggerType} testId={tid('name')} />
          <TemplateInput label="프로젝트 설명" multiline value={a.description ?? ''} onChange={(description) => onChange({ ...a, description })} fields={fields} triggerType={triggerType} />
          <Field label="프로젝트 관리자">
            <NativeSelect value={a.managerField ?? ''} onChange={(e) => onChange({ ...a, managerField: e.target.value || null })}>
              <option value="">규칙 소유자</option>{singleUserFields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </NativeSelect>
          </Field>
        </div>
      );
    case 'post_message':
      return (
        <div className="space-y-3">
          <Field label="채널" hint="내가 참여 중인 채널만 고를 수 있습니다. 메시지는 규칙 소유자 이름으로 올라갑니다.">
            <NativeSelect value={a.roomId} onChange={(e) => onChange({ ...a, roomId: e.target.value })}>
              <option value="">채널 선택</option>
              {rooms.data?.filter((r) => r.type === 'CHANNEL').map((r) => <option key={r.id} value={r.id}># {r.name}</option>)}
            </NativeSelect>
          </Field>
          <TemplateInput label="메시지" multiline value={a.body} onChange={(body) => onChange({ ...a, body })} fields={fields} triggerType={triggerType} />
        </div>
      );
    case 'create_event':
      return (
        <div className="space-y-3">
          <TemplateInput label="일정 제목" value={a.title} onChange={(title) => onChange({ ...a, title })} fields={fields} triggerType={triggerType} />
          <TemplateInput label="일정 설명" multiline value={a.description ?? ''} onChange={(description) => onChange({ ...a, description })} fields={fields} triggerType={triggerType} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="며칠 뒤"><Input type="number" min={0} max={365} value={a.dayOffset} onChange={(e) => onChange({ ...a, dayOffset: Number(e.target.value) })} /></Field>
            <Field label="시각 (한국)"><Input type="time" step={900} value={a.time} onChange={(e) => onChange({ ...a, time: e.target.value })} /></Field>
            <Field label="길이 (분)"><Input type="number" min={15} max={1440} step={15} value={a.durationMinutes} onChange={(e) => onChange({ ...a, durationMinutes: Number(e.target.value) })} /></Field>
          </div>
          {uFields.length > 0 && <div className="space-y-1.5"><Label>참석자 (사건 관련자)</Label><CheckList name="참석자 항목" options={uFields} value={a.attendeeFields ?? []} onChange={(attendeeFields) => onChange({ ...a, attendeeFields })} /></div>}
          <Field label="참석자 (지정)"><UserPicker value={a.attendeeUserIds ?? []} onChange={(attendeeUserIds) => onChange({ ...a, attendeeUserIds })} /></Field>
        </div>
      );
    case 'add_comment':
      return <TemplateInput label="댓글" multiline value={a.body} onChange={(body) => onChange({ ...a, body })} fields={fields} triggerType={triggerType} />;
    case 'webhook':
      return (
        <div className="space-y-3">
          <Field label="받는 주소 (https)" hint="내부망·사설 주소는 막혀 있습니다. 5초 안에 응답해야 하며 리다이렉트는 따라가지 않습니다."><Input value={a.url} onChange={(e) => onChange({ ...a, url: e.target.value })} placeholder="https://" /></Field>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={!!a.sign} onCheckedChange={(c) => onChange({ ...a, sign: !!c })} />서명 헤더 보내기 (X-Oogam-Signature: HMAC-SHA256)</label>
        </div>
      );
  }
}

function DryRunPanel({ result, triggerType }: { result: DryRunResult; triggerType: string }) {
  const def = triggerDef(triggerType);
  return (
    <Card data-testid="dry-run-result">
      <CardHeader><CardTitle className="text-base">테스트 실행 결과 (실제로는 아무것도 하지 않았습니다)</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!result.valid ? (
          <ul className="list-disc space-y-1 pl-5 text-danger">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        ) : (
          <>
            <p className="flex items-center gap-1.5">
              {result.matched ? <CheckCircle2 className="size-4 text-green-600" /> : <XCircle className="size-4 text-red-600" />}
              {result.matched ? '예시 사건이 조건과 일치합니다.' : '예시 사건이 조건과 일치하지 않아 실행되지 않습니다.'}
            </p>
            {result.missingPermissions.length > 0 && <p className="text-amber-700">필요한 권한이 없습니다: {result.missingPermissions.join(', ')}</p>}
            <ol className="space-y-2">
              {result.actions.map((a) => (
                <li key={a.index} className="rounded-md border border-border p-3">
                  <p className="font-medium">{a.index + 1}. {a.summary}</p>
                  <dl className="mt-1 grid gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-[8rem_1fr]">
                    {Object.entries(a.rendered).filter(([k]) => k !== 'body' || a.type !== 'webhook').map(([k, v]) => (
                      <div key={k} className="contents"><dt>{k}</dt><dd className="whitespace-pre-wrap break-all text-foreground">{Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v ? JSON.stringify(v) : String(v ?? '')}</dd></div>
                    ))}
                  </dl>
                  {a.warnings.map((w) => <p key={w} className="mt-1 text-xs text-amber-700">{w}</p>)}
                </li>
              ))}
            </ol>
            {result.payload && def && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">예시 사건 내용</summary>
                <pre className="mt-1 overflow-x-auto rounded bg-muted p-2">{JSON.stringify(result.payload, null, 2)}</pre>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** 규칙 만들기·수정: 언제 → 조건 → 실행할 작업 */
export function AutomationBuilder({ rule, initial }: { rule: AutomationRule | null; initial: RuleDraft }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [d, setD] = useState<RuleDraft>(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const [dry, setDry] = useState<DryRunResult | null>(null);
  const [secret, setSecret] = useState<{ value: string; id: string } | null>(null);
  const meta = useQuery({ queryKey: ['automations', 'meta'], queryFn: () => apiGet<AutomationMeta>('/automations/meta') });
  const def = triggerDef(d.triggerType);
  const groups = useMemo(() => {
    const out = new Map<string, typeof AUTOMATION_TRIGGERS>();
    for (const t of AUTOMATION_TRIGGERS) {
      if (meta.data && !meta.data.availableTriggers.includes(t.key) && t.key !== d.triggerType) continue;
      out.set(t.group, [...(out.get(t.group) ?? []), t]);
    }
    return [...out.entries()];
  }, [meta.data, d.triggerType]);
  const allowedActions = meta.data?.allowedActions;

  const save = useMutation({
    mutationFn: () => (rule ? apiPatch<AutomationRule>(`/automations/rules/${rule.id}`, toPayload(d)) : apiPost<AutomationRule>('/automations/rules', toPayload(d))),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['automations'] });
      toast.success(rule ? '규칙을 저장했습니다.' : '규칙을 만들었습니다.');
      if (r.webhookSecret) setSecret({ value: r.webhookSecret, id: r.id });
      else router.push(`/admin/automations/${r.id}`);
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const test = useMutation({
    mutationFn: () => apiPost<DryRunResult>('/automations/dry-run', { triggerType: d.triggerType, triggerConfig: d.triggerConfig, conditions: d.conditions, actions: d.actions }),
    onSuccess: setDry,
    onError: (e) => toast.error((e as Error).message),
  });
  const submit = () => {
    const errs = validateRule(toPayload(d));
    setErrors(errs);
    if (!errs.length) save.mutate();
  };
  const setAction = (i: number, a: AutomationAction) => setD((p) => ({ ...p, actions: p.actions.map((x, j) => (j === i ? a : x)) }));
  const cfg = d.triggerConfig as { frequency?: string; weekdays?: number[]; time?: string; daysBefore?: number };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">기본 정보</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Field label="규칙 이름"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={100} data-testid="rule-name" /></Field>
          <Field label="설명 (선택)"><Textarea rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} maxLength={1000} /></Field>
          {rule && <p className="text-xs text-muted-foreground">저장하면 내가 이 규칙의 소유자가 되고, 작업은 내 권한으로 실행됩니다.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">1. 언제</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <NativeSelect value={d.triggerType} onChange={(e) => { setD(changeTrigger(d, e.target.value)); setDry(null); }} aria-label="트리거" data-testid="trigger-select">
            {groups.map(([g, list]) => (
              <optgroup key={g} label={g}>{list.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</optgroup>
            ))}
          </NativeSelect>
          {def && <p className="text-xs text-muted-foreground">{def.description}</p>}
          {meta.data && def && !meta.data.allowedTriggers.includes(def.key) && <p className="text-xs text-amber-700">이 트리거의 내용을 볼 권한({def.requiredPermission})이 없어 저장할 수 없습니다.</p>}
          {def?.config === 'schedule' && (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="반복">
                <NativeSelect value={cfg.frequency ?? 'WEEKLY'} onChange={(e) => setD({ ...d, triggerConfig: { ...cfg, frequency: e.target.value, weekdays: e.target.value === 'DAILY' ? [] : cfg.weekdays?.length ? cfg.weekdays : [1] } })}>
                  <option value="DAILY">매일</option><option value="WEEKLY">매주</option>
                </NativeSelect>
              </Field>
              <Field label="시각 (15분 단위)"><Input type="time" step={900} value={cfg.time ?? '09:00'} onChange={(e) => setD({ ...d, triggerConfig: { ...cfg, time: e.target.value } })} /></Field>
              {cfg.frequency === 'WEEKLY' && (
                <CheckList name="요일" options={Object.entries(WEEKDAY_LABELS).map(([k, v]) => ({ value: k, label: v }))} value={(cfg.weekdays ?? []).map(String)}
                  onChange={(v) => setD({ ...d, triggerConfig: { ...cfg, weekdays: v.map(Number).sort() } })} />
              )}
            </div>
          )}
          {def?.config === 'due_soon' && (
            <Field label="마감 며칠 전 (0 = 당일)"><Input type="number" min={0} max={30} className="w-32" value={cfg.daysBefore ?? 1} onChange={(e) => setD({ ...d, triggerConfig: { daysBefore: Number(e.target.value) } })} /></Field>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">2. 조건 (모두 만족할 때만, 선택)</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {d.conditions.length === 0 && <p className="text-sm text-muted-foreground">조건이 없으면 사건마다 실행합니다.</p>}
          {d.conditions.map((c, i) => (
            <ConditionRow key={i} index={i} c={c} fields={def?.fields ?? []} onChange={(nc) => setD({ ...d, conditions: d.conditions.map((x, j) => (j === i ? nc : x)) })} onRemove={() => setD({ ...d, conditions: d.conditions.filter((_, j) => j !== i) })} />
          ))}
          {d.conditions.length < 10 && def && <Button type="button" size="sm" variant="outline" onClick={() => setD({ ...d, conditions: [...d.conditions, newCondition(def.fields)] })}><Plus />조건 추가</Button>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">3. 실행할 작업 (순서대로)</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {d.actions.map((a, i) => (
            <div key={i} className="rounded-lg border border-border p-3" data-testid={`action-${i}`}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge variant="muted">{i + 1}</Badge>
                <NativeSelect className="w-56" value={a.type} aria-label="작업 종류" onChange={(e) => setAction(i, emptyAction(e.target.value as AutomationActionType))}>
                  {AUTOMATION_ACTIONS.map((x) => <option key={x.type} value={x.type} disabled={!!allowedActions && !allowedActions.includes(x.type) && x.type !== a.type}>{x.label}{allowedActions && !allowedActions.includes(x.type) ? ' (권한 없음)' : ''}</option>)}
                </NativeSelect>
                <div className="ml-auto flex gap-1">
                  <Button type="button" size="icon" variant="ghost" onClick={() => setD({ ...d, actions: moveItem(d.actions, i, i - 1) })} disabled={i === 0} aria-label="위로"><ArrowUp /></Button>
                  <Button type="button" size="icon" variant="ghost" onClick={() => setD({ ...d, actions: moveItem(d.actions, i, i + 1) })} disabled={i === d.actions.length - 1} aria-label="아래로"><ArrowDown /></Button>
                  <Button type="button" size="icon" variant="ghost" onClick={() => setD({ ...d, actions: d.actions.filter((_, j) => j !== i) })} aria-label="작업 삭제"><Trash2 /></Button>
                </div>
              </div>
              <ActionEditor a={a} index={i} triggerType={d.triggerType} onChange={(na) => setAction(i, na)} />
            </div>
          ))}
          {d.actions.length < 10 && <Button type="button" size="sm" variant="outline" onClick={() => setD({ ...d, actions: [...d.actions, emptyAction('notify')] })}><Plus />작업 추가</Button>}
        </CardContent>
      </Card>

      {errors.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
          <p className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" />저장하기 전에 확인하세요</p>
          <ul className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      {dry && <DryRunPanel result={dry} triggerType={d.triggerType} />}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()}>취소</Button>
        <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending} data-testid="dry-run"><FlaskConical />테스트 실행</Button>
        <Button onClick={submit} disabled={save.isPending} data-testid="save-rule">{rule ? '저장' : '규칙 만들기'}</Button>
      </div>

      <Dialog open={!!secret} onOpenChange={(o) => { if (!o && secret) router.push(`/admin/automations/${secret.id}`); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>웹훅 서명 비밀값</DialogTitle>
            <DialogDescription>지금 한 번만 보여 줍니다. 받는 쪽 서버에 저장해 X-Oogam-Signature 헤더를 검증하세요. 잃어버리면 규칙 화면에서 새로 발급할 수 있습니다.</DialogDescription>
          </DialogHeader>
          <code className="block break-all rounded bg-muted p-3 text-sm" data-testid="webhook-secret">{secret?.value}</code>
          <DialogFooter><Button onClick={() => secret && router.push(`/admin/automations/${secret.id}`)}>확인</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
