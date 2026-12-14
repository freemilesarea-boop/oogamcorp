'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Copy, KeyRound, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { actionDef, describeCondition, describeTrigger } from '@oogam/shared';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/misc';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { ruleState } from '@/features/automations/automation-utils';
import { RunHistory } from '@/features/automations/run-history';
import type { AutomationRule } from '@/features/automations/types';

export default function AutomationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const can = useCan();
  const manage = can('automations.manage');
  const [confirm, setConfirm] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['automations', 'rule', id], queryFn: () => apiGet<AutomationRule>(`/automations/rules/${id}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['automations'] });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => apiPost(`/automations/rules/${id}/enabled`, { enabled }),
    onSuccess: refresh,
    onError: (e) => toast.error((e as Error).message),
  });
  const duplicate = useMutation({
    mutationFn: () => apiPost<AutomationRule>(`/automations/rules/${id}/duplicate`),
    onSuccess: (r) => { toast.success('복사본을 만들었습니다 (꺼진 상태).'); refresh(); router.push(`/admin/automations/${r.id}`); },
    onError: (e) => toast.error((e as Error).message),
  });
  const rotate = useMutation({
    mutationFn: () => apiPost<{ webhookSecret: string }>(`/automations/rules/${id}/webhook-secret`),
    onSuccess: (r) => { setSecret(r.webhookSecret); refresh(); },
    onError: (e) => toast.error((e as Error).message),
  });

  if (q.isLoading) return <LoadingRows rows={6} />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const r = q.data;
  const st = ruleState(r);
  const hasWebhook = r.actions.some((a) => a.type === 'webhook');

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <Badge variant={st.variant}>{st.label}</Badge>
          <h1 className="mt-2 text-xl font-semibold" data-testid="rule-title">{r.name}</h1>
          {r.description && <p className="mt-1 text-sm text-muted-foreground whitespace-pre-line">{r.description}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            소유자 {r.owner.name} · 실행 {r.runCount}회{r.lastRunAt ? ` · 마지막 ${formatDateTime(r.lastRunAt)}` : ''}
            {r.nextScheduledAt ? ` · 다음 예약 ${formatDateTime(r.nextScheduledAt)}` : ''}
          </p>
        </div>
        {manage && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm"><Switch checked={r.enabled} onCheckedChange={(v) => toggle.mutate(v)} aria-label="규칙 켜기/끄기" />{r.enabled ? '켜짐' : '꺼짐'}</label>
            <Button size="sm" variant="outline" asChild><Link href={`/admin/automations/${id}/edit`}><Pencil />수정</Link></Button>
            <Button size="sm" variant="outline" onClick={() => duplicate.mutate()} disabled={duplicate.isPending}><Copy />복제</Button>
            {hasWebhook && <Button size="sm" variant="outline" onClick={() => rotate.mutate()}><KeyRound />서명 비밀값 새로 발급</Button>}
            <Button size="sm" variant="outline" onClick={() => setConfirm(true)}><Trash2 />삭제</Button>
          </div>
        )}
      </div>

      {r.pausedReason === 'RATE_LIMIT' && !r.enabled && (
        <p className="flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"><AlertTriangle className="size-4" />1시간 실행 한도를 넘어 자동으로 멈췄습니다. 조건을 확인한 뒤 다시 켜 주세요.</p>
      )}
      {r.ownerIssue && <p className="flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert"><AlertTriangle className="size-4" />{r.ownerIssue}</p>}
      {secret && (
        <div className="rounded-md border border-border bg-muted/50 p-3 text-sm">
          <p className="mb-1 font-medium">새 웹훅 서명 비밀값 (지금 한 번만 보입니다)</p>
          <code className="block break-all" data-testid="webhook-secret">{secret}</code>
        </div>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">규칙</CardTitle></CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-[7rem_1fr]">
          <span className="text-muted-foreground">언제</span><span>{describeTrigger(r.triggerType, r.triggerConfig)}</span>
          <span className="text-muted-foreground">조건</span>
          <span>{r.conditions.length ? r.conditions.map((c) => describeCondition(r.triggerType, c)).join(' 그리고 ') : '없음 (사건마다 실행)'}</span>
          <span className="text-muted-foreground">실행할 작업</span>
          <ol className="list-decimal space-y-0.5 pl-5">{r.actions.map((a, i) => <li key={i}>{actionDef(a.type)?.label ?? a.type}{'title' in a && a.title ? `: ${a.title}` : 'name' in a && a.name ? `: ${a.name}` : ''}</li>)}</ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">실행 기록</CardTitle></CardHeader>
        <CardContent><RunHistory ruleId={id} /></CardContent>
      </Card>

      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="규칙을 삭제할까요?" description="삭제하면 더 이상 실행되지 않습니다. 실행 기록은 90일 동안 보관된 뒤 지워집니다." confirmLabel="삭제"
        onConfirm={async () => { await apiDelete(`/automations/rules/${id}`); toast.success('규칙을 삭제했습니다.'); refresh(); router.push('/admin/automations'); }} />
    </div>
  );
}
