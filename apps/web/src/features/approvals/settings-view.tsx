'use client';
import { APPROVAL_TYPE_LABELS, APPROVAL_TYPES, ROLE_LABELS, SYSTEM_ROLES, type ApprovalType } from '@oogam/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Lock, Plus, Trash2, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { useDepartments, useDirectory } from '@/lib/directory';
import { AMOUNT_RE, cleanAmount, krw } from '@/features/finance/common';
import { ApproverLine } from './approval-form';
import { RULE_STEP_KIND_LABELS, type ApprovalRule, type ApprovalTemplate, type RuleStepInput, type RuleStepKind } from './types';

type Tab = 'templates' | 'rules';
const keys = {
  templates: ['approvals', 'templates', 'all'] as const,
  rules: ['approvals', 'rules'] as const,
};

/** 전자결재 › 양식·규정 (approvals.manage) */
export function ApprovalSettingsView() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab: Tab = sp.get('tab') === 'rules' ? 'rules' : 'templates';
  const setTab = (t: string) => router.replace(t === 'templates' ? pathname : `${pathname}?tab=${t}`, { scroll: false });
  return (
    <>
      <Tabs value={tab} onValueChange={setTab} className="mb-4">
        <TabsList>
          <TabsTrigger noPanel value="templates">결재 양식</TabsTrigger>
          <TabsTrigger noPanel value="rules">전결 규정</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'templates' ? <TemplatesPanel /> : <RulesPanel />}
    </>
  );
}

// ───────────────────────── 결재 양식 ─────────────────────────

function TemplatesPanel() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: keys.templates, queryFn: () => apiGet<ApprovalTemplate[]>('/approvals/settings/templates', { includeInactive: 'true' }) });
  const [editing, setEditing] = useState<ApprovalTemplate | 'new' | null>(null);
  const toggle = useMutation({
    mutationFn: (t: ApprovalTemplate) => apiPatch(`/approvals/settings/templates/${t.id}`, { isActive: !t.isActive }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['approvals', 'templates'] }); toast.success('변경했습니다.'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (t: ApprovalTemplate) => apiDelete(`/approvals/settings/templates/${t.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['approvals', 'templates'] }); toast.success('양식을 삭제했습니다.'); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <p className="text-sm text-muted-foreground">결재 작성 화면에서 양식을 고르면 종류·제목·내용(서식)이 채워집니다.</p>
        <Button className="ml-auto" onClick={() => setEditing('new')}><Plus /> 양식 추가</Button>
      </div>
      {list.error ? <ErrorState error={list.error} /> : list.isLoading || !list.data ? <LoadingRows /> : list.data.length === 0 ? (
        <EmptyState title="결재 양식이 없습니다" description="자주 쓰는 품의·지출 결의 서식을 양식으로 만들어 두세요." action={<Button onClick={() => setEditing('new')}><Plus /> 양식 추가</Button>} />
      ) : (
        <Table>
          <THead>
            <TR><TH>양식</TH><TH>종류</TH><TH>금액</TH><TH>기본 결재선</TH><TH>상태</TH><TH className="w-48" /></TR>
          </THead>
          <TBody>
            {list.data.map((t) => (
              <TR key={t.id}>
                <TD>
                  <p className="font-medium">{t.name}</p>
                  {t.description && <p className="text-xs text-muted-foreground">{t.description}</p>}
                </TD>
                <TD>{APPROVAL_TYPE_LABELS[t.type]}</TD>
                <TD>{t.amountRequired ? '필수' : '선택'}</TD>
                <TD>{t.defaultApproverIds.length ? `${t.defaultApproverIds.length}명` : '-'}</TD>
                <TD>{t.isActive ? <Badge variant="success">사용 중</Badge> : <Badge variant="muted">중지</Badge>}</TD>
                <TD className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>수정</Button>
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(t)}>{t.isActive ? '사용 중지' : '다시 사용'}</Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`${t.name} 삭제`} onClick={() => confirm(`「${t.name}」 양식을 삭제할까요?\n이 양식으로 작성된 결재가 있으면 삭제되지 않으니 사용 중지하세요.`) && remove.mutate(t)}><Trash2 /></Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent wide>
          {editing && <TemplateForm template={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function TemplateForm({ template, onDone }: { template?: ApprovalTemplate; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(template?.name ?? '');
  const [type, setType] = useState<ApprovalType>(template?.type ?? 'GENERAL');
  const [description, setDescription] = useState(template?.description ?? '');
  const [titleTemplate, setTitleTemplate] = useState(template?.titleTemplate ?? '');
  const [bodyTemplate, setBodyTemplate] = useState(template?.bodyTemplate ?? '');
  const [amountRequired, setAmountRequired] = useState(template?.amountRequired ?? false);
  const [approvers, setApprovers] = useState<string[]>(template?.defaultApproverIds ?? []);
  const [sortOrder, setSortOrder] = useState(String(template?.sortOrder ?? 0));
  const [submitted, setSubmitted] = useState(false);
  const nameError = !name.trim() ? '양식 이름을 입력하세요.' : undefined;
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(), type, description: description.trim() || null, titleTemplate: titleTemplate || null, bodyTemplate,
        amountRequired, defaultApproverIds: approvers, sortOrder: Number(sortOrder) || 0,
      };
      return template ? apiPatch(`/approvals/settings/templates/${template.id}`, body) : apiPost('/approvals/settings/templates', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['approvals', 'templates'] }); toast.success('저장했습니다.'); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{template ? '결재 양식 수정' : '결재 양식 추가'}</DialogTitle>
        <DialogDescription>본문 서식은 결재 내용 칸에 그대로 채워집니다. 기본 결재선은 맞는 전결 규정이 없을 때 쓰입니다.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); setSubmitted(true); if (!nameError) save.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem_6rem]">
          <Field label="양식 이름" htmlFor="tpl-name" error={submitted ? nameError : undefined}>
            <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </Field>
          <Field label="문서 종류" htmlFor="tpl-type">
            <NativeSelect id="tpl-type" value={type} onChange={(e) => setType(e.target.value as ApprovalType)}>
              {APPROVAL_TYPES.map((t) => <option key={t} value={t}>{APPROVAL_TYPE_LABELS[t]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="순서" htmlFor="tpl-order">
            <Input id="tpl-order" type="number" min={0} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
          </Field>
        </div>
        <Field label="설명" htmlFor="tpl-desc">
          <Input id="tpl-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} placeholder="언제 쓰는 양식인지" />
        </Field>
        <Field label="제목 기본값 (선택)" htmlFor="tpl-title">
          <Input id="tpl-title" value={titleTemplate} onChange={(e) => setTitleTemplate(e.target.value)} maxLength={200} placeholder="예: [구매] " />
        </Field>
        <Field label="본문 서식" htmlFor="tpl-body">
          <Textarea id="tpl-body" rows={8} value={bodyTemplate} onChange={(e) => setBodyTemplate(e.target.value)} maxLength={20000} placeholder={'1. 목적\n2. 내역\n3. 기대 효과'} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={amountRequired} onChange={(e) => setAmountRequired(e.target.checked)} /> 금액 입력 필수
        </label>
        <div>
          <p className="mb-1.5 text-[13px] font-medium">기본 결재선 (선택)</p>
          <ApproverLine value={approvers} onChange={setApprovers} exclude={[]} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>취소</Button>
          <Button type="submit" loading={save.isPending}>저장</Button>
        </DialogFooter>
      </form>
    </>
  );
}

// ───────────────────────── 전결 규정 ─────────────────────────

const amountRange = (r: Pick<ApprovalRule, 'minAmount' | 'maxAmount'>) =>
  !r.minAmount && !r.maxAmount ? '금액 무관' : `${r.minAmount ? `${krw(r.minAmount)} 이상` : ''}${r.minAmount && r.maxAmount ? ' ~ ' : ''}${r.maxAmount ? `${krw(r.maxAmount)} 미만` : ''}`;

const stepLabel = (s: ApprovalRule['steps'][number]) =>
  s.kind === 'USER' ? s.user?.name ?? '(알 수 없음)' : s.kind === 'ROLE' ? `${s.roleName ?? s.roleKey} 역할` : '요청자 부서장';

/** 규정 목록의 결재선 칸: 전결 규정이면 '부서장 계통 → 전결권자 전결' */
const lineLabel = (r: ApprovalRule) =>
  r.finalApprover ? `부서장 계통 → ${stepLabel(r.finalApprover)} 전결` : r.steps.map(stepLabel).join(' → ');

const FINAL_KIND_LABELS: Record<RuleStepKind, string> = { DEPT_HEAD: '부서장 (팀장 전결)', ROLE: '역할 (예: 경영진·최고관리자)', USER: '특정 사용자' };

function RulesPanel() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: keys.rules, queryFn: () => apiGet<ApprovalRule[]>('/approvals/settings/rules') });
  const [editing, setEditing] = useState<ApprovalRule | 'new' | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ['approvals'] });
  const toggle = useMutation({
    mutationFn: (r: ApprovalRule) => apiPatch(`/approvals/settings/rules/${r.id}`, { isActive: !r.isActive }),
    onSuccess: () => { invalidate(); toast.success('변경했습니다.'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (r: ApprovalRule) => apiDelete(`/approvals/settings/rules/${r.id}`),
    onSuccess: () => { invalidate(); toast.success('삭제했습니다.'); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <div className="mb-3 flex items-start gap-2">
        <p className="text-sm text-muted-foreground">
          문서 종류·금액(최소 이상, 최대 미만)·기안자 부서로 결재선을 정합니다. 여러 규정이 맞으면 부서 지정 → 금액 구간 지정 → 우선순위(작은 값) 순으로 가장 구체적인 규정 하나가 적용됩니다.
          기안자 본인은 결재선에서 빠지고 같은 사람은 한 번만 들어갑니다.
          <br />
          <strong className="font-medium text-foreground">전결 규정</strong>은 최종 결재자(전결권자)만 정하면 상신할 때 기안자 부서장 계통으로 결재선을 자동 구성하고 전결권자에서 끊습니다.
          (예: 50만원 이하 → 부서장 전결, 500만원 이하 → 경영진 전결, 그 이상 → 최고관리자) 금액이 없는 문서는 상한 없는 구간으로 보며, 전결권자가 없으면 최고관리자 결재로 올립니다.
        </p>
        <Button className="ml-auto shrink-0" onClick={() => setEditing('new')}><Plus /> 규정 추가</Button>
      </div>
      {list.error ? <ErrorState error={list.error} /> : list.isLoading || !list.data ? <LoadingRows /> : list.data.length === 0 ? (
        <EmptyState title="전결 규정이 없습니다" description="금액대별 결재선을 규정으로 만들면 결재 작성 시 자동으로 채워집니다." action={<Button onClick={() => setEditing('new')}><Plus /> 규정 추가</Button>} />
      ) : (
        <Table>
          <THead>
            <TR><TH>규정</TH><TH>종류</TH><TH>금액</TH><TH>부서</TH><TH>결재선</TH><TH>우선순위</TH><TH>상태</TH><TH className="w-44" /></TR>
          </THead>
          <TBody>
            {list.data.map((r) => (
              <TR key={r.id}>
                <TD>
                  <p className="flex items-center gap-1 font-medium">{r.locked && <Lock className="size-3" aria-label="변경 불가" />}{r.name}</p>
                  {r.description && <p className="text-xs text-muted-foreground">{r.description}</p>}
                </TD>
                <TD>{APPROVAL_TYPE_LABELS[r.type]}</TD>
                <TD className="whitespace-nowrap text-xs">{amountRange(r)}</TD>
                <TD>{r.department?.name ?? '전체'}</TD>
                <TD className="text-xs">
                  {r.finalApprover && <Badge variant="info" className="mr-1">전결</Badge>}
                  {lineLabel(r)}
                </TD>
                <TD className="tabular-nums">{r.priority}</TD>
                <TD>{r.isActive ? <Badge variant="success">사용 중</Badge> : <Badge variant="muted">중지</Badge>}</TD>
                <TD className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>수정</Button>
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(r)}>{r.isActive ? '중지' : '사용'}</Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`${r.name} 삭제`} onClick={() => confirm(`「${r.name}」 규정을 삭제할까요?`) && remove.mutate(r)}><Trash2 /></Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent wide>
          {editing && <RuleForm rule={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RuleSteps({ value, onChange }: { value: RuleStepInput[]; onChange: (v: RuleStepInput[]) => void }) {
  const { data: users = [] } = useDirectory();
  const byId = new Map(users.map((u) => [u.id, u]));
  const set = (i: number, s: RuleStepInput) => onChange(value.map((v, j) => (j === i ? s : v)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...value];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      <ol className="space-y-1.5" aria-label="규정 결재선">
        {value.map((s, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm">
            <span className="w-5 text-center text-xs font-semibold tabular-nums text-muted-foreground">{i + 1}</span>
            <NativeSelect aria-label={`${i + 1}단계 종류`} className="w-36" value={s.kind} onChange={(e) => {
              const kind = e.target.value as RuleStepKind;
              set(i, kind === 'ROLE' ? { kind, roleKey: 'EXECUTIVE' } : { kind });
            }}>
              {(Object.keys(RULE_STEP_KIND_LABELS) as RuleStepKind[]).map((k) => <option key={k} value={k}>{RULE_STEP_KIND_LABELS[k]}</option>)}
            </NativeSelect>
            {s.kind === 'ROLE' && (
              <NativeSelect aria-label={`${i + 1}단계 역할`} className="w-32" value={s.roleKey ?? ''} onChange={(e) => set(i, { kind: 'ROLE', roleKey: e.target.value })}>
                {SYSTEM_ROLES.filter((r) => r !== 'GUEST').map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                {s.roleKey && !(SYSTEM_ROLES as readonly string[]).includes(s.roleKey) && <option value={s.roleKey}>{s.roleKey}</option>}
              </NativeSelect>
            )}
            {s.kind === 'USER' && (
              <div className="min-w-48 flex-1">
                <UserPicker multiple={false} value={s.userId ? [s.userId] : []} onChange={(ids) => set(i, { kind: 'USER', userId: ids[0] })} placeholder={s.userId ? byId.get(s.userId)?.name ?? '사용자 선택' : '사용자 선택'} />
              </div>
            )}
            {s.kind === 'ROLE' && <span className="text-xs text-muted-foreground">가장 먼저 입사한 활성 구성원</span>}
            {s.kind === 'DEPT_HEAD' && <span className="text-xs text-muted-foreground">기안자 부서장 (본인이면 상위 부서장)</span>}
            <span className="ml-auto flex">
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`${i + 1}단계 위로`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`${i + 1}단계 아래로`} disabled={i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`${i + 1}단계 제거`} onClick={() => onChange(value.filter((_, j) => j !== i))}><X /></Button>
            </span>
          </li>
        ))}
      </ol>
      {value.length < 10 && (
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...value, { kind: 'DEPT_HEAD' }])}><Plus /> 단계 추가</Button>
      )}
    </div>
  );
}

function RuleForm({ rule, onDone }: { rule?: ApprovalRule; onDone: () => void }) {
  const qc = useQueryClient();
  const { data: depts = [] } = useDepartments();
  const [name, setName] = useState(rule?.name ?? '');
  const [description, setDescription] = useState(rule?.description ?? '');
  const [type, setType] = useState<ApprovalType>(rule?.type ?? 'EXPENSE');
  const [minAmount, setMinAmount] = useState(rule?.minAmount ?? '');
  const [maxAmount, setMaxAmount] = useState(rule?.maxAmount ?? '');
  const [departmentId, setDepartmentId] = useState(rule?.departmentId ?? '');
  const [steps, setSteps] = useState<RuleStepInput[]>(
    rule?.steps.map((s) => (s.kind === 'USER' ? { kind: 'USER', userId: s.userId ?? undefined } : s.kind === 'ROLE' ? { kind: 'ROLE', roleKey: s.roleKey ?? undefined } : { kind: 'DEPT_HEAD' })) ?? [{ kind: 'DEPT_HEAD' }],
  );
  const [mode, setMode] = useState<'STEPS' | 'DELEGATION'>(rule ? (rule.finalApprover ? 'DELEGATION' : 'STEPS') : 'DELEGATION');
  const [finalApprover, setFinalApprover] = useState<RuleStepInput>(
    rule?.finalApprover
      ? { kind: rule.finalApprover.kind, ...(rule.finalApprover.userId ? { userId: rule.finalApprover.userId } : {}), ...(rule.finalApprover.roleKey ? { roleKey: rule.finalApprover.roleKey } : {}) }
      : { kind: 'DEPT_HEAD' },
  );
  const [locked, setLocked] = useState(rule?.locked ?? false);
  const [priority, setPriority] = useState(String(rule?.priority ?? 100));
  const [submitted, setSubmitted] = useState(false);

  const amt = (v: string) => (v ? cleanAmount(v) : '');
  const errors = {
    name: !name.trim() ? '규정 이름을 입력하세요.' : undefined,
    min: minAmount && !AMOUNT_RE.test(amt(minAmount)) ? '금액 형식이 올바르지 않습니다.' : undefined,
    max: maxAmount && !AMOUNT_RE.test(amt(maxAmount)) ? '금액 형식이 올바르지 않습니다.' : undefined,
    steps: mode === 'DELEGATION'
      ? (finalApprover.kind === 'USER' && !finalApprover.userId ? '전결권자를 선택하세요.' : undefined)
      : steps.length === 0 ? '결재선 단계를 1개 이상 지정하세요.' : steps.some((s) => s.kind === 'USER' && !s.userId) ? '사용자를 선택하세요.' : undefined,
  };
  const ok = !Object.values(errors).some(Boolean);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(), description: description.trim() || null, type,
        minAmount: minAmount ? amt(minAmount) : null, maxAmount: maxAmount ? amt(maxAmount) : null,
        departmentId: departmentId || null, locked, priority: Number(priority) || 0,
        ...(mode === 'DELEGATION' ? { finalApprover } : { steps, finalApprover: null }),
      };
      return rule ? apiPatch(`/approvals/settings/rules/${rule.id}`, body) : apiPost('/approvals/settings/rules', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['approvals'] }); toast.success('저장했습니다.'); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{rule ? '전결 규정 수정' : '전결 규정 추가'}</DialogTitle>
        <DialogDescription>금액 구간은 최소 이상 · 최대 미만입니다. 비워 두면 제한이 없습니다. 금액이 없는 문서는 0원으로 봅니다(전결권자 지정 규정은 상한 없는 구간).</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); setSubmitted(true); if (ok) save.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <Field label="규정 이름" htmlFor="rule-name" error={submitted ? errors.name : undefined}>
            <Input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="예: 지출 100만원 이상" />
          </Field>
          <Field label="문서 종류" htmlFor="rule-type">
            <NativeSelect id="rule-type" value={type} onChange={(e) => setType(e.target.value as ApprovalType)}>
              {APPROVAL_TYPES.map((t) => <option key={t} value={t}>{APPROVAL_TYPE_LABELS[t]}</option>)}
            </NativeSelect>
          </Field>
        </div>
        <Field label="설명 (선택)" htmlFor="rule-desc">
          <Input id="rule-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="최소 금액 (이상)" htmlFor="rule-min" error={submitted ? errors.min : undefined}>
            <Input id="rule-min" inputMode="decimal" className="text-right tabular-nums" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="제한 없음" />
          </Field>
          <Field label="최대 금액 (미만)" htmlFor="rule-max" error={submitted ? errors.max : undefined}>
            <Input id="rule-max" inputMode="decimal" className="text-right tabular-nums" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} placeholder="제한 없음" />
          </Field>
          <Field label="기안자 부서" htmlFor="rule-dept">
            <NativeSelect id="rule-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">전체 부서</option>
              {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="우선순위" htmlFor="rule-priority" hint="작을수록 먼저">
            <Input id="rule-priority" type="number" min={0} value={priority} onChange={(e) => setPriority(e.target.value)} />
          </Field>
        </div>
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3 text-sm" role="radiogroup" aria-label="결재선 방식">
            <span className="text-[13px] font-medium">결재선</span>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="rule-mode" checked={mode === 'DELEGATION'} onChange={() => setMode('DELEGATION')} /> 전결권자 지정 (부서장 계통 자동)
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="rule-mode" checked={mode === 'STEPS'} onChange={() => setMode('STEPS')} /> 단계 직접 지정
            </label>
          </div>
          {mode === 'DELEGATION' ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-2 text-sm">
              <span className="text-xs text-muted-foreground">최종 결재자</span>
              <NativeSelect aria-label="전결권자 종류" className="w-56" value={finalApprover.kind} onChange={(e) => {
                const kind = e.target.value as RuleStepKind;
                setFinalApprover(kind === 'ROLE' ? { kind, roleKey: 'EXECUTIVE' } : { kind });
              }}>
                {(Object.keys(FINAL_KIND_LABELS) as RuleStepKind[]).map((k) => <option key={k} value={k}>{FINAL_KIND_LABELS[k]}</option>)}
              </NativeSelect>
              {finalApprover.kind === 'ROLE' && (
                <NativeSelect aria-label="전결권자 역할" className="w-36" value={finalApprover.roleKey ?? ''} onChange={(e) => setFinalApprover({ kind: 'ROLE', roleKey: e.target.value })}>
                  {SYSTEM_ROLES.filter((r) => r !== 'GUEST').map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </NativeSelect>
              )}
              {finalApprover.kind === 'USER' && (
                <div className="min-w-48 flex-1">
                  <UserPicker multiple={false} value={finalApprover.userId ? [finalApprover.userId] : []} onChange={(ids) => setFinalApprover({ kind: 'USER', userId: ids[0] })} placeholder="사용자 선택" />
                </div>
              )}
              <p className="w-full text-xs text-muted-foreground">
                결재선 = 기안자 부서장 → 상위 부서장 … (전결권자보다 낮은 직급까지) → 전결권자. 작성자가 넣은 결재선에 전결권자가 있으면 그 뒤는 잘라 냅니다.
              </p>
            </div>
          ) : (
            <RuleSteps value={steps} onChange={setSteps} />
          )}
          {submitted && errors.steps && <p className="mt-1 text-xs text-danger" role="alert">{errors.steps}</p>}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> 결재선 변경 불가 (작성자가 바꿀 수 없고 서버에서 강제)
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>취소</Button>
          <Button type="submit" loading={save.isPending}>저장</Button>
        </DialogFooter>
      </form>
    </>
  );
}
