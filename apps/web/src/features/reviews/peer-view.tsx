'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EyeOff } from 'lucide-react';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { apiGet } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { ReviewForm } from './review-form';
import type { PeerViewData } from './types';
import { AnswersView, WriteBadge } from './ui';

export function PeerReviewPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['reviews', 'peer', id], queryFn: () => apiGet<PeerViewData>(`/reviews/participants/${id}/peer`), retry: false });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  const v = q.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title={`${v.reviewee.name} 동료 평가`}
        description={`${v.cycle.name} · 평가 기간 ${formatDate(v.cycle.periodStart)} ~ ${formatDate(v.cycle.periodEnd)}${v.cycle.peerDueDate ? ` · 마감 ${formatDate(v.cycle.peerDueDate)}` : ''}`}
        actions={<WriteBadge status={v.review?.status ?? null} />}
      />
      <p className="flex items-center gap-1.5 rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">
        <EyeOff className="size-4 shrink-0" />
        피평가자에게는 작성자 이름 없이, 동료 응답이 3명 이상일 때만 모아서 공개됩니다. 매니저와 인사 담당자는 작성자를 볼 수 있습니다.
      </p>
      <Card>
        <CardContent className="pt-5">
          {v.can.write ? (
            <ReviewForm template={v.template} kind="PEER" okr={v.okr} initial={v.review} saveUrl={`/reviews/participants/${id}/reviews/peer`} onSubmitted={() => qc.invalidateQueries({ queryKey: ['reviews'] })} />
          ) : v.review ? (
            <AnswersView template={v.template} kind="PEER" answers={v.review.answers} okr={v.okr} />
          ) : (
            <p className="text-sm text-muted-foreground">
              <Badge variant="muted" className="mr-2">작성 기간 아님</Badge>
              동료 평가 단계가 시작되면 작성할 수 있습니다.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
