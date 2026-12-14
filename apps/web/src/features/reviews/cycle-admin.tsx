'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, ChevronRight, Download, Plus, Scale, SkipForward, Trash2, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/misc';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDate } from '@/lib/utils';
import { CYCLE_TYPE_LABELS, ratingText, STAGE_LABELS } from './review-utils';
import type { Cycle, CycleDetail, CycleParticipantRow } from './types';
import { StageBadge, StageStepper, WriteBadge } from './ui';

const onErr = (e: unknown) => toast.error((e as Error).message);

export function CyclesList() {
  const q = useQuery({ queryKey: ['reviews', 'cycles'], queryFn: () => apiGet<Cycle[]>('/reviews/cycles') });
  return (
    <>
      <PageHeader
        title="평가 주기 관리"
        description="평가 주기를 만들고 단계(자기 → 동료 → 매니저 → 보정 → 결과 공개)를 진행합니다."
        actions={<Button asChild><Link href="/admin/reviews/cycles/new"><Plus />주기 만들기</Link></Button>}
      />
      {q.error ? <ErrorState error={q.error} /> : !q.data ? <LoadingRows /> : q.data.length === 0 ? (
        <EmptyState title="평가 주기가 없습니다" description="분기·반기·연간 평가 주기를 만들어 시작하세요." />
      ) : (
        <ul className="space-y-2">
          {q.data.map((c) => (
            <li key={c.id}>
              <Link href={`/admin/reviews/cycles/${c.id}`} className="block">
                <Card className="flex flex-wrap items-center gap-3 p-4 hover:bg-muted/40">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{c.name}</p>
                    <p className="text-xs text-muted-foreground">{CYCLE_TYPE_LABELS[c.type]} · {formatDate(c.periodStart)} ~ {formatDate(c.periodEnd)} · {c.templateName} · 대상자 {c.participantCount}명</p>
                  </div>
                  <StageBadge status={c.status} />
                  <ChevronRight className="size-4 text-muted-foreground" />
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Stat({ label, value, total }: { label: string; value: number; total?: number }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}{total !== undefined && <span className="text-sm font-normal text-muted-foreground"> / {total}</span>}</p>
    </div>
  );
}

export function CycleDetailView({ id }: { id: string }) {
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['reviews', 'cycle', id], queryFn: () => apiGet<CycleDetail>(`/reviews/cycles/${id}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['reviews'] });
  const advance = useMutation({
    mutationFn: () => apiPost<{ stageLabel: string; notified: number }>(`/reviews/cycles/${id}/advance`),
    onSuccess: (r) => { toast.success(`'${r.stageLabel}' 단계로 넘어갔습니다. 알림 ${r.notified}명`); refresh(); },
    onError: onErr,
  });
  const remind = useMutation({
    mutationFn: (participantIds?: string[]) => apiPost<{ recipients: number }>(`/reviews/cycles/${id}/remind`, { participantIds }),
    onSuccess: (r) => toast.success(`미제출자 ${r.recipients}명에게 독촉 알림을 보냈습니다.`),
    onError: onErr,
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/reviews/cycles/${id}`),
    onSuccess: () => { toast.success('삭제했습니다.'); router.push('/admin/reviews/cycles'); },
    onError: onErr,
  });
  const toggleText = useMutation({
    mutationFn: (v: boolean) => apiPatch(`/reviews/cycles/${id}`, { showPeerTextWhenFew: v }),
    onSuccess: refresh,
    onError: onErr,
  });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  const c = q.data;
  const writing = ['SELF', 'PEER', 'MANAGER'].includes(c.status);
  const exportHref = `/api/v1/reviews/cycles/${id}/export`;

  return (
    <div className="space-y-5">
      <PageHeader
        title={c.name}
        description={`${CYCLE_TYPE_LABELS[c.type]} · 평가 기간 ${formatDate(c.periodStart)} ~ ${formatDate(c.periodEnd)} · 양식: ${c.template.name}`}
        actions={
          <>
            {c.status === 'DRAFT' && <Button variant="ghost" onClick={() => window.confirm('이 주기를 삭제할까요?') && remove.mutate()}><Trash2 />삭제</Button>}
            {writing && <Button variant="outline" loading={remind.isPending} onClick={() => remind.mutate(undefined)}><BellRing />미제출자 독촉</Button>}
            {can('reviews.results') && ['MANAGER', 'CALIBRATION', 'RELEASED', 'CLOSED'].includes(c.status) && (
              <Button asChild variant="outline"><Link href={`/admin/reviews/cycles/${id}/calibration`}><Scale />보정 화면</Link></Button>
            )}
            {can('reviews.results') && <Button asChild variant="outline"><a href={exportHref}><Download />결과 내보내기</a></Button>}
            {c.nextStage && (
              <Button
                loading={advance.isPending}
                onClick={() => window.confirm(`'${STAGE_LABELS[c.nextStage!]}' 단계로 넘어갈까요?${c.nextStage === 'RELEASED' ? ' 피평가자에게 결과가 공개됩니다.' : ''}`) && advance.mutate()}
              >
                <SkipForward />{c.status === 'DRAFT' ? '평가 시작' : `${STAGE_LABELS[c.nextStage]}(으)로`}
              </Button>
            )}
          </>
        }
      />
      <StageStepper cycle={c} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="대상자" value={c.stats.total} />
        <Stat label="자기 평가 제출" value={c.stats.selfSubmitted} total={c.stats.total} />
        {c.peerEnabled && <Stat label="동료 평가 제출" value={c.stats.peerSubmitted} total={c.stats.peerApproved} />}
        {c.peerEnabled && <Stat label="동료 지명 승인 대기" value={c.stats.peerProposed} />}
        <Stat label="매니저 평가 제출" value={c.stats.managerSubmitted} total={c.stats.total} />
        <Stat label="결과 확인" value={c.stats.acknowledged} total={c.stats.total} />
      </div>
      {c.stats.noReviewer > 0 && <p className="text-sm text-amber-700 dark:text-amber-300">매니저가 지정되지 않은 대상자가 {c.stats.noReviewer}명 있습니다. 아래 표에서 지정하세요.</p>}
      {c.peerEnabled && (
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={c.showPeerTextWhenFew} onCheckedChange={(v) => toggleText.mutate(v)} aria-label="동료 응답 3명 미만 서술 의견 공개" />
          동료 응답이 3명 미만이어도 서술 의견을 작성자 없이 공개
        </label>
      )}
      {c.status === 'DRAFT' || c.status === 'SELF' || c.status === 'PEER' ? <AddParticipant cycleId={id} onDone={refresh} /> : null}
      <ParticipantTable c={c} onRemind={(pid) => remind.mutate([pid])} refresh={refresh} />
    </div>
  );
}

function AddParticipant({ cycleId, onDone }: { cycleId: string; onDone: () => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const m = useMutation({
    mutationFn: () => apiPost(`/reviews/cycles/${cycleId}/participants`, { userId: ids[0] }),
    onSuccess: () => { toast.success('대상자를 추가했습니다.'); setIds([]); onDone(); },
    onError: onErr,
  });
  return (
    <form className="flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <UserPicker value={ids} onChange={setIds} multiple={false} placeholder="대상자 추가" className="flex-1" />
      <Button type="submit" variant="outline" disabled={!ids.length} loading={m.isPending}><UserPlus />추가</Button>
    </form>
  );
}

function ReviewerCell({ row, editable, refresh }: { row: CycleParticipantRow; editable: boolean; refresh: () => void }) {
  const [editing, setEditing] = useState(false);
  const m = useMutation({
    mutationFn: (reviewerId: string | null) => apiPatch(`/reviews/participants/${row.id}/reviewer`, { reviewerId }),
    onSuccess: () => { toast.success('매니저를 바꿨습니다.'); setEditing(false); refresh(); },
    onError: onErr,
  });
  if (editing) {
    return <UserPicker value={row.reviewer ? [row.reviewer.id] : []} onChange={(v) => m.mutate(v[0] ?? null)} multiple={false} exclude={[row.reviewee.id]} placeholder="매니저 선택" className="min-w-40" />;
  }
  return (
    <span className="inline-flex items-center gap-1">
      {row.reviewer?.name ?? <Badge variant="warning">미지정</Badge>}
      {editable && <Button size="sm" variant="link" className="h-auto text-xs" onClick={() => setEditing(true)}>변경</Button>}
    </span>
  );
}

function ParticipantTable({ c, onRemind, refresh }: { c: CycleDetail; onRemind: (pid: string) => void; refresh: () => void }) {
  const [filter, setFilter] = useState('');
  const remove = useMutation({ mutationFn: (pid: string) => apiDelete(`/reviews/participants/${pid}`), onSuccess: refresh, onError: onErr });
  const rows = c.participants.filter((r) => !filter || r.reviewee.name.includes(filter) || (r.department ?? '').includes(filter));
  const editableReviewer = !['CALIBRATION', 'RELEASED', 'CLOSED'].includes(c.status);
  const removable = ['DRAFT', 'SELF'].includes(c.status);
  const writing = ['SELF', 'PEER', 'MANAGER'].includes(c.status);
  const labels = c.template.ratingLabels;
  return (
    <div className="space-y-2">
      <Input className="max-w-xs" placeholder="이름·부서 검색" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="대상자 검색" />
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2">대상자</th><th className="px-3 py-2">부서</th><th className="px-3 py-2">매니저</th><th className="px-3 py-2">자기</th>
              {c.peerEnabled && <th className="px-3 py-2">동료</th>}
              <th className="px-3 py-2">매니저 평가</th>
              {c.canSeeRatings && <th className="px-3 py-2">최종 등급</th>}
              <th className="px-3 py-2">확인</th><th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-3 py-2 font-medium"><Link className="hover:underline" href={`/admin/reviews/participants/${r.id}`}>{r.reviewee.name}</Link></td>
                <td className="px-3 py-2 text-muted-foreground">{r.department ?? '—'}</td>
                <td className="px-3 py-2"><ReviewerCell row={r} editable={editableReviewer} refresh={refresh} /></td>
                <td className="px-3 py-2"><WriteBadge status={r.self} /></td>
                {c.peerEnabled && <td className="px-3 py-2 text-xs tabular-nums">{r.peers.submitted}/{r.peers.approved}{r.peers.proposed ? ` (+${r.peers.proposed} 대기)` : ''}</td>}
                <td className="px-3 py-2"><WriteBadge status={r.manager} />{c.canSeeRatings && r.managerRating ? <span className="ml-1 text-xs text-muted-foreground">{r.managerRating}</span> : null}</td>
                {c.canSeeRatings && <td className="px-3 py-2 text-xs">{ratingText(r.finalRating, labels)}</td>}
                <td className="px-3 py-2 text-xs">{r.acknowledgedAt ? formatDate(r.acknowledgedAt) : '—'}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {writing && <Button size="icon-sm" variant="ghost" aria-label={`${r.reviewee.name} 관련 미제출자 독촉`} onClick={() => onRemind(r.id)}><BellRing /></Button>}
                  {removable && <Button size="icon-sm" variant="ghost" aria-label={`${r.reviewee.name} 대상자에서 제외`} onClick={() => window.confirm('대상자에서 제외할까요? 작성한 평가도 삭제됩니다.') && remove.mutate(r.id)}><Trash2 /></Button>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">대상자가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
