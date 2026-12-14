'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, ShieldCheck, UserPlus, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { ApiError, apiDelete, apiGet, apiPost } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/utils';
import { ReviewForm } from './review-form';
import type { ParticipantView, PeerSummary, TemplateSnapshot } from './types';
import { AnswersView, RatingPill, StageStepper, WriteBadge } from './ui';

const onErr = (e: unknown) => toast.error((e as Error).message);

export function ParticipantPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['reviews', 'participant', id], queryFn: () => apiGet<ParticipantView>(`/reviews/participants/${id}`), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ['reviews'] });
  if (q.error) {
    const body = q.error instanceof ApiError ? (q.error.body as { code?: string; peerPath?: string } | undefined) : undefined;
    if (body?.code === 'PEER_VIEW' && body.peerPath) {
      return <p className="text-sm">동료 평가는 <Link className="underline" href={body.peerPath}>동료 평가 화면</Link>에서 작성합니다.</p>;
    }
    return <ErrorState error={q.error} />;
  }
  if (!q.data) return <LoadingRows />;
  const v = q.data;
  const released = v.cycle.status === 'RELEASED' || v.cycle.status === 'CLOSED';
  const title = v.viewer.reviewee ? `내 평가 — ${v.cycle.name}` : `${v.reviewee.name} 평가 — ${v.cycle.name}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        description={`${v.reviewee.department ?? '부서 없음'}${v.reviewee.title ? ` · ${v.reviewee.title}` : ''} · 평가 기간 ${formatDate(v.cycle.periodStart)} ~ ${formatDate(v.cycle.periodEnd)} · 매니저 ${v.reviewer?.name ?? '미지정'}`}
      />
      <StageStepper cycle={v.cycle} />
      {v.viewer.reviewee ? <RevieweeSections v={v} released={released} refresh={refresh} /> : <StaffSections v={v} released={released} refresh={refresh} />}
    </div>
  );
}

function RevieweeSections({ v, released, refresh }: { v: ParticipantView; released: boolean; refresh: () => void }) {
  return (
    <>
      {released && <ResultCard v={v} refresh={refresh} />}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2">자기 평가 <WriteBadge status={v.self?.status ?? null} /></CardTitle></CardHeader>
        <CardContent>
          {v.can.writeSelf ? (
            <ReviewForm template={v.template} kind="SELF" okr={v.okr} initial={v.self} saveUrl={`/reviews/participants/${v.id}/reviews/self`} onSubmitted={refresh} />
          ) : v.self ? (
            <AnswersView template={v.template} kind="SELF" answers={v.self.answers} okr={v.okr} />
          ) : (
            <p className="text-sm text-muted-foreground">{v.cycle.status === 'DRAFT' ? '아직 시작 전입니다.' : '자기 평가 작성 기간이 아닙니다.'}</p>
          )}
        </CardContent>
      </Card>
      {v.cycle.peerEnabled && !released && (
        <Card>
          <CardHeader>
            <CardTitle>동료 평가자 추천</CardTitle>
            <p className="text-[13px] text-muted-foreground">함께 일한 동료를 최대 {v.maxPeers}명까지 추천하면 매니저가 승인합니다. 동료가 쓴 평가는 결과 공개 후 작성자 없이 모아서만 보입니다.</p>
          </CardHeader>
          <CardContent className="space-y-3">
            {v.myNominations && v.myNominations.length > 0 ? (
              <ul className="space-y-1 text-sm">
                {v.myNominations.map((n) => (
                  <li key={n.id} className="flex items-center gap-2">
                    <span>{n.peer.name}</span>
                    <Badge variant={n.status === 'APPROVED' ? 'success' : n.status === 'REJECTED' ? 'muted' : 'warning'}>{n.status === 'APPROVED' ? '승인됨' : n.status === 'REJECTED' ? '반려' : '승인 대기'}</Badge>
                    {n.status === 'PROPOSED' && <RemoveNomination id={n.id} refresh={refresh} />}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">추천한 동료가 없습니다.</p>}
            {v.can.nominate && <NominateForm v={v} refresh={refresh} />}
          </CardContent>
        </Card>
      )}
    </>
  );
}

function ResultCard({ v, refresh }: { v: ParticipantView; refresh: () => void }) {
  const [comment, setComment] = useState('');
  const ack = useMutation({
    mutationFn: () => apiPost(`/reviews/participants/${v.id}/acknowledge`, { comment }),
    onSuccess: () => { toast.success('평가 결과를 확인했습니다.'); refresh(); },
    onError: onErr,
  });
  return (
    <Card className="border-foreground/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4" />평가 결과</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-6">
          <div><p className="text-xs text-muted-foreground">최종 등급</p><div className="mt-1 text-lg" data-testid="final-rating"><RatingPill value={v.finalRating} labels={v.template.ratingLabels} /></div></div>
          {v.manager && <div><p className="text-xs text-muted-foreground">매니저 종합 등급</p><div className="mt-1"><RatingPill value={v.manager.overallRating} labels={v.template.ratingLabels} /></div></div>}
        </div>
        {v.manager ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">매니저 평가</h3>
            <AnswersView template={v.template} kind="MANAGER" answers={v.manager.answers} />
          </section>
        ) : <p className="text-sm text-muted-foreground">제출된 매니저 평가가 없습니다.</p>}
        {v.cycle.peerEnabled && v.peerSummary && <PeerSummaryView summary={v.peerSummary} template={v.template} />}
        <div className="rounded-md border border-border p-3">
          {v.acknowledgedAt ? (
            <p className="flex items-center gap-1.5 text-sm"><CheckCircle2 className="size-4 text-green-600" />{formatDateTime(v.acknowledgedAt)}에 확인했습니다.{v.acknowledgeComment && <span className="text-muted-foreground"> — {v.acknowledgeComment}</span>}</p>
          ) : v.can.acknowledge ? (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); ack.mutate(); }}>
              <label htmlFor="ack-comment" className="text-sm font-medium">결과 확인 (의견은 선택)</label>
              <Textarea id="ack-comment" rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="매니저에게 남길 의견이 있으면 적어 주세요." />
              <Button type="submit" loading={ack.isPending}><Check />확인했습니다</Button>
            </form>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function PeerSummaryView({ summary, template }: { summary: PeerSummary; template: TemplateSnapshot }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">동료 피드백 <span className="font-normal text-muted-foreground">({summary.responded}명 응답 · 작성자 비공개)</span></h3>
      {summary.mode === 'NONE' && <p className="text-sm text-muted-foreground">제출된 동료 평가가 없습니다.</p>}
      {summary.mode === 'HIDDEN' && <p className="text-sm text-muted-foreground">익명 보호를 위해 동료 응답이 3명 이상일 때만 공개됩니다.</p>}
      {summary.mode === 'TEXT_ONLY' && <p className="text-xs text-muted-foreground">응답이 3명 미만이라 등급 평균 없이 서술 의견만 작성자 없이 보여 줍니다.</p>}
      {summary.ratings.length > 0 && (
        <ul className="space-y-1 text-sm">
          {summary.ratings.map((r) => <li key={r.questionId} className="flex justify-between gap-2"><span>{r.title}</span><span className="tabular-nums">평균 {r.average.toFixed(1)} / 5</span></li>)}
        </ul>
      )}
      {summary.competencies.map((c) => (
        <div key={c.questionId}>
          <p className="text-[13px] text-muted-foreground">{c.title}</p>
          <ul className="grid gap-1 text-sm sm:grid-cols-2">{c.items.map((i) => <li key={i.name} className="flex justify-between"><span>{i.name}</span><span className="tabular-nums">{i.average.toFixed(1)}</span></li>)}</ul>
        </div>
      ))}
      {summary.texts.map((t) => (
        <div key={t.questionId}>
          <p className="text-[13px] text-muted-foreground">{t.title}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">{t.answers.map((a, i) => <li key={i} className="whitespace-pre-wrap">{a}</li>)}</ul>
        </div>
      ))}
      <span className="sr-only">{template.name}</span>
    </section>
  );
}

function RemoveNomination({ id, refresh }: { id: string; refresh: () => void }) {
  const m = useMutation({ mutationFn: () => apiDelete(`/reviews/nominations/${id}`), onSuccess: refresh, onError: onErr });
  return <Button size="icon-sm" variant="ghost" aria-label="지명 취소" onClick={() => m.mutate()}><X /></Button>;
}

function NominateForm({ v, refresh }: { v: ParticipantView; refresh: () => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const taken = [...(v.myNominations ?? []), ...(v.nominations ?? [])].map((n) => n.peer.id);
  const m = useMutation({
    mutationFn: () => apiPost(`/reviews/participants/${v.id}/peers`, { peerIds: ids }),
    onSuccess: () => { toast.success(v.viewer.reviewee ? '추천했습니다. 매니저 승인 후 확정됩니다.' : '동료 평가자를 지정했습니다.'); setIds([]); refresh(); },
    onError: onErr,
  });
  return (
    <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <UserPicker value={ids} onChange={(x) => setIds(x.slice(0, v.maxPeers))} exclude={[v.reviewee.id, ...(v.reviewer ? [v.reviewer.id] : []), ...taken]} placeholder="동료 선택" className="sm:flex-1" />
      <Button type="submit" disabled={!ids.length} loading={m.isPending}><UserPlus />{v.viewer.reviewee ? '추천' : '지정'}</Button>
    </form>
  );
}

function StaffSections({ v, released, refresh }: { v: ParticipantView; released: boolean; refresh: () => void }) {
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => apiPost(`/reviews/nominations/${id}/decide`, { approve }),
    onSuccess: refresh,
    onError: onErr,
  });
  const labels = v.template.ratingLabels;
  return (
    <>
      {(released || v.viewer.admin) && (
        <Card>
          <CardHeader><CardTitle>최종 결과</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-6 text-sm">
            <div><p className="text-xs text-muted-foreground">최종 등급</p><RatingPill value={v.finalRating} labels={labels} /></div>
            {v.calibrationReason && <div><p className="text-xs text-muted-foreground">보정 사유</p><p>{v.calibrationReason}</p></div>}
            <div><p className="text-xs text-muted-foreground">결과 확인</p><p>{v.acknowledgedAt ? `${formatDateTime(v.acknowledgedAt)}${v.acknowledgeComment ? ` — ${v.acknowledgeComment}` : ''}` : '미확인'}</p></div>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2">자기 평가 {v.self ? <WriteBadge status="SUBMITTED" /> : <Badge variant="muted">제출 전</Badge>}</CardTitle></CardHeader>
        <CardContent>{v.self ? <AnswersView template={v.template} kind="SELF" answers={v.self.answers} okr={v.okr} /> : <p className="text-sm text-muted-foreground">피평가자가 제출하면 볼 수 있습니다.</p>}</CardContent>
      </Card>
      {v.cycle.peerEnabled && (
        <Card>
          <CardHeader>
            <CardTitle>동료 평가</CardTitle>
            <p className="text-[13px] text-muted-foreground">작성자 이름은 매니저·인사 담당자에게만 보이며, 피평가자에게는 공개되지 않습니다.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="space-y-1 text-sm">
              {(v.nominations ?? []).map((n) => (
                <li key={n.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{n.peer.name}</span>
                  <span className="text-xs text-muted-foreground">추천: {n.nominatedBy.name}</span>
                  <Badge variant={n.status === 'APPROVED' ? (n.submitted ? 'success' : 'info') : n.status === 'REJECTED' ? 'muted' : 'warning'}>
                    {n.status === 'APPROVED' ? (n.submitted ? '제출 완료' : '승인됨') : n.status === 'REJECTED' ? '반려' : '승인 대기'}
                  </Badge>
                  {n.status === 'PROPOSED' && v.can.approve && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => decide.mutate({ id: n.id, approve: true })}>승인</Button>
                      <Button size="sm" variant="ghost" onClick={() => decide.mutate({ id: n.id, approve: false })}>반려</Button>
                    </>
                  )}
                  {!n.submitted && !released && v.can.approve && <RemoveNomination id={n.id} refresh={refresh} />}
                </li>
              ))}
              {(v.nominations ?? []).length === 0 && <li className="text-muted-foreground">지명된 동료가 없습니다.</li>}
            </ul>
            {v.can.nominate && <NominateForm v={v} refresh={refresh} />}
            {(v.peers ?? []).map((p) => (
              <details key={p.id} className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">{p.author?.name} 의 동료 평가</summary>
                <div className="mt-3"><AnswersView template={v.template} kind="PEER" answers={p.answers} /></div>
              </details>
            ))}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2">매니저 평가 <WriteBadge status={v.manager?.status ?? null} /></CardTitle></CardHeader>
        <CardContent>
          {v.can.writeManager ? (
            <ReviewForm template={v.template} kind="MANAGER" okr={v.okr} initial={v.manager} saveUrl={`/reviews/participants/${v.id}/reviews/manager`} withOverall onSubmitted={refresh} />
          ) : v.manager ? (
            <div className="space-y-3">
              <div className="text-sm">종합 등급: <RatingPill value={v.manager.overallRating} labels={labels} /></div>
              <AnswersView template={v.template} kind="MANAGER" answers={v.manager.answers} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{v.viewer.manager ? '매니저 평가 단계에서 작성할 수 있습니다.' : '아직 작성되지 않았습니다.'}</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
