'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { AUTOMATION_PRESETS, triggerDef } from '@oogam/shared';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/utils';
import { actionsSummary, ruleState, ruleSummary, RUN_STATUS_VARIANT, runStatusLabel } from '@/features/automations/automation-utils';
import type { AutomationMeta, AutomationRule } from '@/features/automations/types';

export default function AutomationsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const manage = can('automations.manage');
  const [tab, setTab] = useState('rules');
  const list = useQuery({ queryKey: ['automations', 'rules'], queryFn: () => apiGet<AutomationRule[]>('/automations/rules') });
  const meta = useQuery({ queryKey: ['automations', 'meta'], queryFn: () => apiGet<AutomationMeta>('/automations/meta') });
  const toggle = useMutation({
    mutationFn: (r: AutomationRule) => apiPost(`/automations/rules/${r.id}/enabled`, { enabled: !r.enabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['automations'] }),
    onError: (e) => toast.error((e as Error).message),
  });
  const presets = AUTOMATION_PRESETS.filter((p) => !meta.data || meta.data.availableTriggers.includes(p.triggerType));

  return (
    <>
      <PageHeader
        title="업무 자동화"
        description="이런 일이 생기면 → 이렇게 한다. 업무·계약·문의 같은 사건에 맞춰 알림·업무 만들기 등을 자동으로 실행합니다."
        actions={manage ? <Button size="sm" asChild><Link href="/admin/automations/new"><Plus />규칙 만들기</Link></Button> : undefined}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="rules">규칙</TabsTrigger>
          <TabsTrigger value="templates">템플릿</TabsTrigger>
        </TabsList>
        <TabsContent value="rules">
          {list.isLoading ? <LoadingRows rows={5} /> : list.error ? <ErrorState error={list.error} /> : !list.data?.length ? (
            <EmptyState icon={Workflow} title="아직 자동화 규칙이 없습니다" description={manage ? '템플릿에서 시작하거나 새 규칙을 만들어 보세요.' : undefined}
              action={manage ? <Button size="sm" variant="outline" onClick={() => setTab('templates')}>템플릿 보기</Button> : undefined} />
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border" data-testid="rule-list">
              {list.data.map((r) => {
                const st = ruleState(r);
                return (
                  <li key={r.id} className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-3">
                    <Link href={`/admin/automations/${r.id}`} className="min-w-0 flex-1 hover:underline-offset-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={st.variant}>{st.label}</Badge>
                        <span className="truncate text-[15px] font-medium">{r.name}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{ruleSummary(r)}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        소유자 {r.owner.name} · 실행 {r.runCount}회
                        {r.lastRunAt ? ` · 마지막 실행 ${formatDateTime(r.lastRunAt)}` : ' · 아직 실행 안 됨'}
                      </p>
                    </Link>
                    <div className="flex shrink-0 items-center gap-2">
                      {r.lastRunStatus && <Badge variant={RUN_STATUS_VARIANT[r.lastRunStatus]}>{runStatusLabel(r.lastRunStatus)}</Badge>}
                      {manage && <Switch checked={r.enabled} onCheckedChange={() => toggle.mutate(r)} aria-label={`${r.name} 켜기/끄기`} disabled={!r.available && !r.enabled} />}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="templates">
          <div className="grid gap-3 sm:grid-cols-2" data-testid="template-gallery">
            {presets.map((p) => (
              <Card key={p.key}>
                <CardContent className="flex h-full flex-col gap-2 p-4">
                  <p className="font-medium">{p.name}</p>
                  <p className="text-sm text-muted-foreground">{p.description}</p>
                  <p className="text-xs text-muted-foreground">{triggerDef(p.triggerType)?.label} → {actionsSummary(p.actions)}</p>
                  {p.hint && <p className="text-xs text-amber-700">{p.hint}</p>}
                  <div className="mt-auto pt-2">
                    {manage ? <Button size="sm" variant="outline" asChild><Link href={`/admin/automations/new?preset=${p.key}`}>이 템플릿으로 만들기</Link></Button> : <span className="text-xs text-muted-foreground">규칙을 만들려면 자동화 관리 권한이 필요합니다.</span>}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}
