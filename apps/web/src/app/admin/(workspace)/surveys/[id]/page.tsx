'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, CheckCircle2, Lock, Pencil, Play, Square, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { RespondForm } from '@/features/surveys/respond-form';
import { StatusBadge } from '@/features/surveys/status-badge';
import { ANONYMITY_LABELS, AUDIENCE_LABELS, RESULTS_VISIBILITY_LABELS, type SurveyDetail } from '@/features/surveys/types';

export default function SurveyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'close' | 'delete' | null>(null);
  const q = useQuery({ queryKey: ['surveys', 'detail', id], queryFn: () => apiGet<SurveyDetail>(`/surveys/${id}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['surveys'] });

  const submit = useMutation({
    mutationFn: (body: unknown) => (editing ? apiPut(`/surveys/${id}/responses/me`, body) : apiPost(`/surveys/${id}/responses`, body)),
    onSuccess: () => { toast.success(editing ? '응답을 수정했습니다.' : '응답을 제출했습니다. 참여해 주셔서 감사합니다.'); setEditing(false); refresh(); },
    onError: (e) => toast.error((e as Error).message),
  });
  const action = useMutation({
    mutationFn: (kind: 'publish' | 'close' | 'delete') => (kind === 'delete' ? apiDelete(`/surveys/${id}`) : apiPost(`/surveys/${id}/${kind}`)),
    onSuccess: (_r, kind) => {
      toast.success(kind === 'publish' ? '설문을 시작했습니다.' : kind === 'close' ? '설문을 마감했습니다.' : '설문을 삭제했습니다.');
      refresh();
      if (kind === 'delete') router.push('/admin/surveys');
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (q.isLoading) return <LoadingRows rows={6} />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const s = q.data;
  const status = s.effectiveStatus;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={status} />
          <Badge variant="muted">{ANONYMITY_LABELS[s.anonymity]}</Badge>
          {s.kind === 'POLL' && <Badge variant="outline">공지 투표</Badge>}
        </div>
        <h1 className="mt-2 text-xl font-semibold leading-tight sm:text-2xl" data-testid="survey-title">{s.title}</h1>
        {s.description && <p className="mt-2 text-sm text-muted-foreground whitespace-pre-line">{s.description}</p>}
        <p className="mt-2 text-xs text-muted-foreground">
          {s.author?.name ?? '알 수 없음'} · 대상 {AUDIENCE_LABELS[s.audience]}
          {s.audience === 'DEPARTMENTS' ? `(${s.audienceDepartments.map((d) => d.name).join(', ')})` : s.audience === 'USERS' ? `(${s.audienceUserCount}명)` : ''}
          {s.opensAt ? ` · 시작 ${formatDateTime(s.opensAt)}` : ''}{s.closesAt ? ` · 마감 ${formatDateTime(s.closesAt)}` : ''}
          {' · '}결과 {RESULTS_VISIBILITY_LABELS[s.resultsVisibility]}
          {s.responseCount !== undefined ? ` · 응답 ${s.responseCount}명` : ''}
        </p>
        {s.anonymity === 'ANONYMOUS' && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3.5" aria-hidden />익명 설문입니다. 응답 내용은 응답자와 연결되지 않으며, 작성자도 누가 무엇을 답했는지 볼 수 없습니다.</p>
        )}
      </div>

      {s.canManage && (
        <div className="mb-4 flex flex-wrap gap-2">
          {s.status !== 'CLOSED' && <Button size="sm" variant="outline" asChild><Link href={`/admin/surveys/${s.id}/edit`}><Pencil />수정</Link></Button>}
          {s.status === 'DRAFT' && <Button size="sm" onClick={() => action.mutate('publish')} loading={action.isPending}><Play />설문 시작</Button>}
          {s.status === 'OPEN' && <Button size="sm" variant="outline" onClick={() => setConfirm('close')}><Square />지금 마감</Button>}
          {s.status !== 'DRAFT' && <Button size="sm" variant="outline" asChild><Link href={`/admin/surveys/${s.id}/results`}><BarChart3 />결과</Link></Button>}
          <Button size="sm" variant="ghost" onClick={() => setConfirm('delete')}><Trash2 />삭제</Button>
        </div>
      )}

      {status === 'DRAFT' ? (
        <Card><CardContent className="pt-5"><RespondForm questions={s.questions} preview /></CardContent></Card>
      ) : !s.inAudience ? (
        <Notice>이 설문의 응답 대상이 아닙니다.</Notice>
      ) : status === 'SCHEDULED' ? (
        <Notice>{formatDateTime(s.opensAt)}에 시작됩니다.</Notice>
      ) : s.canRespond || editing ? (
        <RespondForm
          key={editing ? 'edit' : 'new'} questions={s.questions} initial={editing ? s.myAnswers : null}
          onSubmit={(body) => submit.mutate(body)} submitting={submit.isPending} submitLabel={editing ? '수정 저장' : '제출'}
        />
      ) : s.responded ? (
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-lg border border-border px-4 py-3" data-testid="survey-responded">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="text-sm">
              <p className="font-medium">응답을 제출했습니다.</p>
              {s.anonymity === 'ANONYMOUS' && <p className="text-muted-foreground">익명 설문이라 제출한 답변은 다시 보여드리지 않습니다.</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.canEditResponse && <Button variant="outline" onClick={() => setEditing(true)}><Pencil />응답 수정</Button>}
            {s.resultsVisible && !s.canManage && <Button variant="outline" asChild><Link href={`/admin/surveys/${s.id}/results`}><BarChart3 />결과 보기</Link></Button>}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <Notice>마감된 설문입니다.</Notice>
          {s.resultsVisible && !s.canManage && <Button variant="outline" asChild><Link href={`/admin/surveys/${s.id}/results`}><BarChart3 />결과 보기</Link></Button>}
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'close' ? '설문을 지금 마감할까요?' : '설문을 삭제할까요?'}
        description={confirm === 'close' ? '마감하면 더 이상 응답을 받을 수 없습니다.' : '설문과 응답이 목록에서 사라집니다.'}
        confirmLabel={confirm === 'close' ? '마감' : '삭제'}
        onConfirm={async () => { if (confirm) await action.mutateAsync(confirm); }}
      />
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
