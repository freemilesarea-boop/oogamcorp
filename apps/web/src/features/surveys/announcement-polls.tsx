'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/misc';
import { apiGet, apiPost } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { cn, formatDateTime } from '@/lib/utils';
import { LockedResults, ResultsView } from './results-view';
import { RespondForm } from './respond-form';
import { fromLocalInput } from './survey-utils';
import { RESULTS_VISIBILITY_LABELS, type Anonymity, type PollWithResults, type ResultsVisibility } from './types';

/** 공지 상세에 붙는 빠른 투표 (같은 설문 엔진의 한 문항 설문) */
export function AnnouncementPolls({ announcementId, canAdd }: { announcementId: string; canAdd: boolean }) {
  const can = useCan();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const enabled = can('surveys.read');
  const polls = useQuery({
    queryKey: ['surveys', 'polls', announcementId],
    queryFn: () => apiGet<PollWithResults[]>('/surveys/polls', { announcementId }),
    enabled,
  });
  const vote = useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => apiPost(`/surveys/${id}/responses`, body),
    onSuccess: () => { toast.success('투표했습니다.'); void qc.invalidateQueries({ queryKey: ['surveys', 'polls', announcementId] }); },
    onError: (e) => toast.error((e as Error).message),
  });
  if (!enabled) return null;
  const list = polls.data ?? [];
  if (!list.length && !(canAdd && can('surveys.create'))) return null;
  return (
    <div className="space-y-3 border-t border-border pt-4">
      {list.map((p) => (
        <div key={p.id} className="rounded-lg border border-border p-4" data-testid="announcement-poll">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <BarChart3 className="size-3.5" aria-hidden />
            <span>투표{p.anonymity === 'ANONYMOUS' ? ' · 익명' : ''}{p.questions[0]?.type === 'MULTI_CHOICE' ? ' · 여러 개 선택' : ''}</span>
            {p.closesAt && <span>· 마감 {formatDateTime(p.closesAt)}</span>}
            {p.effectiveStatus === 'CLOSED' && <span>· 마감됨</span>}
            {p.responseCount !== undefined && <span className="ml-auto tabular-nums">{p.responseCount}명 참여</span>}
          </div>
          {p.canRespond ? (
            <RespondForm questions={p.questions} onSubmit={(body) => vote.mutate({ id: p.id, body })} submitting={vote.isPending} submitLabel="투표" />
          ) : (
            <>
              <p className="mb-2 text-[15px] font-medium">{p.title}</p>
              {p.results ? (
                p.results.locked ? <LockedResults message={p.results.lockedMessage ?? ''} /> : <ResultsView questions={p.questions} results={p.results} compact />
              ) : (
                <p className="text-sm text-muted-foreground">{p.responded ? '투표했습니다. 결과는 공개 조건이 되면 볼 수 있습니다.' : p.inAudience ? '마감된 투표입니다.' : '투표 대상이 아닙니다.'}</p>
              )}
            </>
          )}
        </div>
      ))}
      {canAdd && can('surveys.create') && (adding ? <PollForm announcementId={announcementId} onDone={() => setAdding(false)} /> : (
        <Button variant="outline" size="sm" onClick={() => setAdding(true)}><Plus />투표 추가</Button>
      ))}
    </div>
  );
}

function PollForm({ announcementId, onDone }: { announcementId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [anonymity, setAnonymity] = useState<Anonymity>('NAMED');
  const [visibility, setVisibility] = useState<ResultsVisibility>('AFTER_RESPONSE');
  const [closesAt, setClosesAt] = useState('');
  const create = useMutation({
    mutationFn: () => apiPost('/surveys/polls', {
      announcementId, question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean), multiple, anonymity, resultsVisibility: visibility, closesAt: fromLocalInput(closesAt),
    }),
    onSuccess: () => { toast.success('투표를 추가했습니다.'); void qc.invalidateQueries({ queryKey: ['surveys', 'polls', announcementId] }); onDone(); },
    onError: (e) => toast.error((e as Error).message),
  });
  const valid = question.trim() && options.map((o) => o.trim()).filter(Boolean).length >= 2;
  return (
    <div className="space-y-2 rounded-lg border border-border p-4">
      <Input aria-label="투표 질문" placeholder="투표 질문" value={question} maxLength={200} onChange={(e) => setQuestion(e.target.value)} />
      {options.map((o, i) => (
        <div key={i} className="flex gap-1.5">
          <Input aria-label={`보기 ${i + 1}`} placeholder={`보기 ${i + 1}`} value={o} maxLength={300} onChange={(e) => setOptions(options.map((x, k) => (k === i ? e.target.value : x)))} />
          <Button type="button" size="icon" variant="ghost" aria-label={`보기 ${i + 1} 삭제`} disabled={options.length <= 2} onClick={() => setOptions(options.filter((_, k) => k !== i))}><X /></Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="ghost" disabled={options.length >= 20} onClick={() => setOptions([...options, ''])}><Plus />보기 추가</Button>
      <div className="grid gap-2 sm:grid-cols-3">
        <NativeSelect aria-label="응답 방식" value={anonymity} onChange={(e) => setAnonymity(e.target.value as Anonymity)}>
          <option value="NAMED">실명</option><option value="ANONYMOUS">익명 (3명 이상일 때 결과 공개)</option>
        </NativeSelect>
        <NativeSelect aria-label="결과 공개" value={visibility} onChange={(e) => setVisibility(e.target.value as ResultsVisibility)}>
          {(Object.keys(RESULTS_VISIBILITY_LABELS) as ResultsVisibility[]).map((k) => <option key={k} value={k}>{RESULTS_VISIBILITY_LABELS[k]}</option>)}
        </NativeSelect>
        <Input type="datetime-local" aria-label="마감 (선택)" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} />
      </div>
      <div className={cn('flex flex-wrap items-center justify-between gap-2 pt-1')}>
        <label className="flex items-center gap-2 text-sm"><Switch checked={multiple} onCheckedChange={setMultiple} /><Label>여러 개 선택 허용</Label></label>
        <div className="flex gap-1.5">
          <Button size="sm" variant="ghost" onClick={onDone}>취소</Button>
          <Button size="sm" onClick={() => create.mutate()} disabled={!valid} loading={create.isPending}>투표 추가</Button>
        </div>
      </div>
    </div>
  );
}
