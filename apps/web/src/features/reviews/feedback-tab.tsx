'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart, Lock, MessageSquarePlus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { timeAgo } from '@/lib/utils';
import type { FeedbackItem, FeedbackRequests } from './types';

type Box = 'received' | 'given' | 'public' | 'team';
const BOX_LABELS: Record<Box, string> = { received: '받은 피드백', given: '보낸 피드백', public: '공개 칭찬', team: '팀원 피드백' };
const onErr = (e: unknown) => toast.error((e as Error).message);

/** 상시 피드백: 공개 칭찬 / 비공개 피드백(받는 사람 + 그 매니저만), 피드백 요청 */
export function FeedbackTab() {
  const qc = useQueryClient();
  const [box, setBox] = useState<Box>('received');
  const [give, setGive] = useState<{ toId?: string; requestId?: string } | null>(null);
  const [ask, setAsk] = useState(false);
  const list = useQuery({ queryKey: ['reviews', 'feedback', box], queryFn: () => apiGet<{ items: FeedbackItem[] }>('/reviews/feedback', { box }) });
  const reqs = useQuery({ queryKey: ['reviews', 'feedback-requests'], queryFn: () => apiGet<FeedbackRequests>('/reviews/feedback/requests') });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['reviews'] });
  const remove = useMutation({ mutationFn: (id: string) => apiDelete(`/reviews/feedback/${id}`), onSuccess: () => { toast.success('삭제했습니다.'); invalidate(); }, onError: onErr });
  const decline = useMutation({ mutationFn: (id: string) => apiPost(`/reviews/feedback/requests/${id}/decline`), onSuccess: invalidate, onError: onErr });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setGive({})}><Heart />칭찬·피드백 보내기</Button>
        <Button variant="outline" onClick={() => setAsk(true)}><MessageSquarePlus />피드백 요청</Button>
      </div>

      {reqs.data && reqs.data.incoming.length > 0 && (
        <Card className="space-y-2 p-4">
          <p className="text-sm font-semibold">받은 피드백 요청</p>
          <ul className="space-y-2">
            {reqs.data.incoming.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{r.requester.name}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.message ?? '피드백을 요청했습니다.'}</span>
                <Button size="sm" onClick={() => setGive({ toId: r.requester.id, requestId: r.id })}>답하기</Button>
                <Button size="sm" variant="ghost" onClick={() => decline.mutate(r.id)}>거절</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Tabs value={box} onValueChange={(v) => setBox(v as Box)}>
        <TabsList>
          {(Object.keys(BOX_LABELS) as Box[]).map((b) => <TabsTrigger key={b} value={b} noPanel>{BOX_LABELS[b]}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {box === 'team' && <p className="text-xs text-muted-foreground">직속 팀원이 받은 피드백(비공개 포함)입니다. 팀원과 매니저만 볼 수 있습니다.</p>}
      {list.error ? <ErrorState error={list.error} /> : !list.data ? <LoadingRows rows={3} /> : list.data.items.length === 0 ? (
        <EmptyState title="아직 피드백이 없습니다" />
      ) : (
        <ul className="space-y-2">
          {list.data.items.map((f) => (
            <li key={f.id}>
              <Card className="space-y-1.5 p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {f.kind === 'PRAISE' ? <Badge variant="success"><Heart className="size-3" />공개 칭찬</Badge> : <Badge variant="muted"><Lock className="size-3" />비공개 피드백</Badge>}
                  <span className="font-medium">{f.from.name}</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="font-medium">{f.to.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{timeAgo(f.createdAt)}</span>
                  {f.mine && (
                    <Button size="icon-sm" variant="ghost" aria-label="삭제" onClick={() => window.confirm('이 피드백을 삭제할까요?') && remove.mutate(f.id)}><Trash2 /></Button>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-sm">{f.body}</p>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {reqs.data && reqs.data.outgoing.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">내가 보낸 요청 {reqs.data.outgoing.length}건</summary>
          <ul className="mt-2 space-y-1">
            {reqs.data.outgoing.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <span>{r.recipient.name}</span>
                <Badge variant={r.status === 'ANSWERED' ? 'success' : r.status === 'DECLINED' ? 'muted' : 'warning'}>{r.status === 'ANSWERED' ? '답변함' : r.status === 'DECLINED' ? '거절' : '대기'}</Badge>
                <span className="text-xs text-muted-foreground">{timeAgo(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <GiveDialog state={give} onClose={() => setGive(null)} onDone={invalidate} />
      <AskDialog open={ask} onClose={() => setAsk(false)} onDone={invalidate} />
    </div>
  );
}

function GiveDialog({ state, onClose, onDone }: { state: { toId?: string; requestId?: string } | null; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const [to, setTo] = useState<string[]>([]);
  const [kind, setKind] = useState<'PRAISE' | 'FEEDBACK'>('PRAISE');
  const [body, setBody] = useState('');
  const open = state !== null;
  const toId = state?.toId ?? to[0];
  const m = useMutation({
    mutationFn: () => apiPost('/reviews/feedback', { toId, kind, body, requestId: state?.requestId }),
    onSuccess: () => {
      toast.success(kind === 'PRAISE' ? '칭찬을 보냈습니다.' : '피드백을 보냈습니다.');
      setBody('');
      setTo([]);
      onDone();
      onClose();
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{state?.requestId ? '요청받은 피드백 보내기' : '칭찬·피드백 보내기'}</DialogTitle>
          <DialogDescription>공개 칭찬은 모든 구성원이 볼 수 있고, 비공개 피드백은 받는 사람과 그 매니저만 볼 수 있습니다.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          {!state?.toId && <Field label="받는 사람"><UserPicker value={to} onChange={setTo} multiple={false} exclude={[me.user.id]} placeholder="동료 선택" /></Field>}
          <div role="radiogroup" aria-label="종류" className="flex gap-2">
            {(['PRAISE', 'FEEDBACK'] as const).map((k) => (
              <Button key={k} type="button" role="radio" aria-checked={kind === k} variant={kind === k ? 'default' : 'outline'} size="sm" onClick={() => setKind(k)}>
                {k === 'PRAISE' ? <><Heart />공개 칭찬</> : <><Lock />비공개 피드백</>}
              </Button>
            ))}
          </div>
          <Field label="내용" htmlFor="fb-body"><Textarea id="fb-body" rows={4} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} required /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>취소</Button>
            <Button type="submit" disabled={!toId || !body.trim()} loading={m.isPending}><Send />보내기</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AskDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const [ids, setIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const m = useMutation({
    mutationFn: () => apiPost<{ requested: number; alreadyOpen: number }>('/reviews/feedback/requests', { recipientIds: ids, message }),
    onSuccess: (r) => {
      toast.success(`${r.requested}명에게 요청했습니다.${r.alreadyOpen ? ` (이미 요청 중 ${r.alreadyOpen}명)` : ''}`);
      setIds([]);
      setMessage('');
      onDone();
      onClose();
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>피드백 요청</DialogTitle>
          <DialogDescription>동료에게 나에 대한 피드백을 요청합니다 (최대 10명).</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Field label="받는 사람"><UserPicker value={ids} onChange={(v) => setIds(v.slice(0, 10))} exclude={[me.user.id]} placeholder="동료 선택" /></Field>
          <Field label="메시지 (선택)" htmlFor="ask-msg"><Textarea id="ask-msg" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="예: 이번 프로젝트에서 제 발표가 어땠는지 알려 주세요." /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>취소</Button>
            <Button type="submit" disabled={!ids.length} loading={m.isPending}>요청</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
