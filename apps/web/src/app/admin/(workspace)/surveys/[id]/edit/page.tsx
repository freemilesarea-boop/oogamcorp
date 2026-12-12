'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { apiGet, apiPatch } from '@/lib/api';
import { SurveyBuilder } from '@/features/surveys/builder';
import { fromLocalInput, toLocalInput } from '@/features/surveys/survey-utils';
import type { SurveyDetail } from '@/features/surveys/types';

export default function EditSurveyPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['surveys', 'detail', id], queryFn: () => apiGet<SurveyDetail>(`/surveys/${id}`) });
  if (q.isLoading) return <LoadingRows rows={6} />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const s = q.data;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="설문 수정" description={s.status === 'DRAFT' ? '시작 전이라 모든 항목을 고칠 수 있습니다.' : '진행 중인 설문은 응답 해석이 바뀌지 않도록 제목·설명·마감 시각만 바꿀 수 있습니다.'} />
      {s.status === 'DRAFT' ? <SurveyBuilder survey={s} /> : s.status === 'OPEN' ? <OpenEdit s={s} /> : <p className="text-sm text-muted-foreground">마감된 설문은 수정할 수 없습니다.</p>}
    </div>
  );
}

function OpenEdit({ s }: { s: SurveyDetail }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [title, setTitle] = useState(s.title);
  const [description, setDescription] = useState(s.description ?? '');
  const [closesAt, setClosesAt] = useState(toLocalInput(s.closesAt));
  const save = useMutation({
    mutationFn: () => apiPatch(`/surveys/${s.id}`, { title: title.trim(), description: description.trim() || null, closesAt: fromLocalInput(closesAt) }),
    onSuccess: () => { toast.success('저장했습니다.'); void qc.invalidateQueries({ queryKey: ['surveys'] }); router.push(`/admin/surveys/${s.id}`); },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Card>
      <CardContent className="space-y-4 pt-5">
        <Field label="제목" htmlFor="ed-title"><Input id="ed-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="설명" htmlFor="ed-desc"><Textarea id="ed-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="마감 (비우면 직접 마감)" htmlFor="ed-close"><Input id="ed-close" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => router.back()}>취소</Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!title.trim()}>저장</Button>
        </div>
      </CardContent>
    </Card>
  );
}
