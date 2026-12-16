'use client';
import { computeChange, isSafeLinkUrl, METRIC_DIRECTION_LABELS, type MetricDirection, type ReportLink } from '@oogam/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, ExternalLink, FileText, ImagePlus, Link2, Paperclip, Plus, Save, Send, Trash2, Undo2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Avatar } from '@/components/ui/misc';
import { uploadDirect } from '@/features/docs/media/upload-client';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';
import type { WorkReportDetail } from './types';
import { ChangeBadge, fmtNum, numText, OutcomeSummary, parseNum, StatusBadge } from './ui';

interface ItemDraft {
  key: string;
  title: string;
  body: string;
  metricName: string;
  unit: string;
  value: string;
  prevValue: string;
  changePct: string;
  direction: MetricDirection;
}

interface Draft {
  title: string;
  summary: string;
  issues: string;
  nextPlan: string;
  links: ReportLink[];
  items: ItemDraft[];
}

let seq = 0;
const newKey = () => `n${++seq}`;
const emptyItem = (): ItemDraft => ({ key: newKey(), title: '', body: '', metricName: '', unit: '', value: '', prevValue: '', changePct: '', direction: 'HIGHER' });

function toDraft(d: WorkReportDetail): Draft {
  return {
    title: d.title ?? '',
    summary: d.summary,
    issues: d.issues,
    nextPlan: d.nextPlan,
    links: d.links.map((l) => ({ ...l })),
    items: d.items.map((i) => ({
      key: i.id,
      title: i.title,
      body: i.body,
      metricName: i.metricName ?? '',
      unit: i.unit ?? '',
      value: numText(i.value),
      prevValue: numText(i.prevValue),
      changePct: i.change.source === 'manual' ? numText(i.changePct) : '',
      direction: i.direction,
    })),
  };
}

/** 저장할 본문 + 입력 오류 */
export function draftPayload(d: Draft): { payload?: object; error?: string } {
  const items = [];
  for (const [n, i] of d.items.entries()) {
    if (!i.title.trim()) return { error: `${n + 1}번째 업무의 업무명을 입력하세요.` };
    const value = parseNum(i.value);
    const prevValue = parseNum(i.prevValue);
    const changePct = parseNum(i.changePct);
    if ([value, prevValue, changePct].some((x) => Number.isNaN(x))) return { error: `'${i.title}'의 숫자 칸을 확인하세요.` };
    items.push({
      title: i.title.trim(),
      body: i.body,
      metricName: i.metricName.trim() || null,
      unit: i.unit.trim() || null,
      value,
      // 비워 두면 서버가 지난 보고의 같은 업무 값을 채운다
      ...(prevValue === null ? {} : { prevValue }),
      changePct,
      direction: i.direction,
    });
  }
  const links = d.links.filter((l) => l.url.trim() || l.label.trim());
  for (const l of links) {
    if (!isSafeLinkUrl(l.url)) return { error: `링크 주소는 https:// 로 시작해야 합니다: ${l.label || l.url || '(빈 주소)'}` };
  }
  return {
    payload: {
      title: d.title.trim() || null,
      summary: d.summary,
      issues: d.issues,
      nextPlan: d.nextPlan,
      links: links.map((l) => ({ label: l.label.trim() || l.url.trim(), url: l.url.trim() })),
      items,
    },
  };
}

export function WorkReportDetailView({ id }: { id: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const key = ['work-reports', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<WorkReportDetail>(`/work-reports/${id}`) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (q.data && (!draft || !dirty)) setDraft(toDraft(q.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const onSaved = (d: WorkReportDetail) => {
    qc.setQueryData(key, d);
    qc.invalidateQueries({ queryKey: ['work-reports', 'list'] });
    setDirty(false);
    setDraft(toDraft(d));
  };

  const save = useMutation({
    mutationFn: async (then?: 'submit') => {
      if (!draft) throw new Error('불러오는 중입니다.');
      const { payload, error } = draftPayload(draft);
      if (error) throw new Error(error);
      let d = await apiPut<WorkReportDetail>(`/work-reports/${id}`, payload);
      if (then === 'submit') d = await apiPost<WorkReportDetail>(`/work-reports/${id}/submit`);
      return { d, then };
    },
    onSuccess: ({ d, then }) => {
      onSaved(d);
      toast.success(then === 'submit' ? '보고를 제출했습니다. 매니저에게 알림이 갔습니다.' : '저장했습니다.');
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : '저장하지 못했습니다.'),
  });
  const unsubmit = useMutation({
    mutationFn: () => apiPost<WorkReportDetail>(`/work-reports/${id}/unsubmit`),
    onSuccess: (d) => { onSaved(d); toast.success('제출을 취소했습니다. 고친 뒤 다시 제출하세요.'); },
    onError: (e) => toast.error(e instanceof Error ? e.message : '처리하지 못했습니다.'),
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/work-reports/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-reports', 'list'] }); setDirty(false); router.push('/admin/work-reports'); },
    onError: (e) => toast.error(e instanceof Error ? e.message : '삭제하지 못했습니다.'),
  });

  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data || !draft) return <LoadingRows />;
  const r = q.data;
  const edit = r.canEdit;
  const patch = (p: Partial<Draft>) => { setDraft({ ...draft, ...p }); setDirty(true); };
  const patchItem = (k: string, p: Partial<ItemDraft>) => patch({ items: draft.items.map((i) => (i.key === k ? { ...i, ...p } : i)) });
  const moveItem = (idx: number, dir: -1 | 1) => {
    const items = [...draft.items];
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    [items[idx], items[j]] = [items[j], items[idx]];
    patch({ items });
  };
  const busy = save.isPending || unsubmit.isPending || remove.isPending;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${r.period === 'WEEKLY' ? '주간' : '월간'} 업무 보고`}
        description={`${r.periodLabel} · ${r.periodStart} ~ ${r.periodEnd}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" asChild><Link href="/admin/work-reports"><ArrowLeft />목록</Link></Button>
            {edit ? (
              <>
                <Button variant="outline" disabled={busy} onClick={() => save.mutate(undefined)}><Save />저장</Button>
                {r.status === 'DRAFT' ? (
                  <Button disabled={busy} onClick={() => save.mutate('submit')}><Send />제출</Button>
                ) : (
                  <Button variant="outline" disabled={busy || dirty} onClick={() => unsubmit.mutate()}><Undo2 />제출 취소</Button>
                )}
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label="보고 삭제"
                  onClick={() => { if (window.confirm('이 보고를 삭제할까요? 첨부·코멘트도 함께 사라집니다.')) remove.mutate(); }}
                >
                  <Trash2 />
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {r.author ? (
          <span className="flex items-center gap-1.5 font-medium"><Avatar name={r.author.name} src={r.author.avatarUrl} className="size-6" />{r.author.name}</span>
        ) : null}
        <StatusBadge status={r.status} />
        {r.submittedAt ? <span className="text-xs text-muted-foreground">제출 {formatDateTime(r.submittedAt)}</span> : null}
        <OutcomeSummary counts={r.counts} />
        {r.previous ? (
          <Link className="text-xs text-primary underline-offset-2 hover:underline" href={`/admin/work-reports/${r.previous.id}`}>
            지난 보고 보기 ({r.previous.periodLabel})
          </Link>
        ) : null}
        {edit && r.status === 'SUBMITTED' && dirty ? <span className="text-xs text-amber-700">고친 내용은 저장해야 반영됩니다.</span> : null}
      </div>

      {edit ? (
        <Input aria-label="보고 제목" placeholder="제목 (선택) — 예: 인스타 캠페인 마무리 주간" value={draft.title} maxLength={200} onChange={(e) => patch({ title: e.target.value })} />
      ) : r.title ? <h2 className="text-lg font-semibold">{r.title}</h2> : null}

      <TextSection label="이번 기간 요약" placeholder="이번 주(달)에 한 일과 성과를 적어 주세요." value={draft.summary} edit={edit} onChange={(v) => patch({ summary: v })} />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">업무별 성과 · 지난 {r.period === 'WEEKLY' ? '주' : '달'} 대비</CardTitle>
          {edit ? <Button size="sm" variant="outline" onClick={() => patch({ items: [...draft.items, emptyItem()] })}><Plus />업무 추가</Button> : null}
        </CardHeader>
        <CardContent className="space-y-3">
          {edit ? (
            <p className="text-xs text-muted-foreground">
              같은 업무(같은 업무명)는 지난 보고의 &lsquo;이번 값&rsquo;이 &lsquo;지난 값&rsquo;으로 자동으로 들어갑니다. 두 값을 넣으면 변화율이 자동 계산되고,
              숫자 지표가 없으면 변화율(%)을 직접 적을 수 있습니다.
            </p>
          ) : null}
          {draft.items.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">업무 항목이 없습니다.</p> : null}
          {edit
            ? draft.items.map((i, idx) => (
                <ItemEditor
                  key={i.key}
                  item={i}
                  index={idx}
                  last={idx === draft.items.length - 1}
                  onChange={(p) => patchItem(i.key, p)}
                  onMove={(d) => moveItem(idx, d)}
                  onRemove={() => patch({ items: draft.items.filter((x) => x.key !== i.key) })}
                />
              ))
            : r.items.map((i) => (
                <div key={i.id} className="rounded-lg border border-border p-3" data-testid="work-item">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{i.title}</span>
                    <ChangeBadge change={i.change} />
                  </div>
                  {i.metricName || i.value !== null || i.prevValue !== null ? (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {i.metricName ? `${i.metricName}: ` : ''}지난 {fmtNum(i.prevValue, i.unit)} → 이번 {fmtNum(i.value, i.unit)}
                      <span className="ml-1 text-xs">({METRIC_DIRECTION_LABELS[i.direction]})</span>
                    </p>
                  ) : null}
                  {i.body ? <p className="mt-1.5 whitespace-pre-wrap text-sm">{i.body}</p> : null}
                </div>
              ))}
          {edit && draft.items.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => patch({ items: [...draft.items, emptyItem()] })}><Plus />업무 추가</Button>
          ) : null}
        </CardContent>
      </Card>

      <TextSection label="문제·이슈" placeholder="막힌 점, 도움이 필요한 점" value={draft.issues} edit={edit} onChange={(v) => patch({ issues: v })} />
      <TextSection label={`다음 ${r.period === 'WEEKLY' ? '주' : '달'} 계획`} placeholder="다음 기간에 할 일" value={draft.nextPlan} edit={edit} onChange={(v) => patch({ nextPlan: v })} />

      <LinksSection links={draft.links} edit={edit} onChange={(links) => patch({ links })} />
      <AttachmentsSection report={r} queryKey={key} />
      <CommentsSection report={r} queryKey={key} />

      {edit && dirty ? (
        <div className="sticky bottom-0 z-30 -mx-1 rounded-t-lg border border-border bg-background/95 p-3 shadow-sm backdrop-blur">
          <div className="flex items-center justify-end gap-2">
            <span className="mr-auto text-sm text-muted-foreground">저장하지 않은 변경이 있습니다.</span>
            <Button variant="outline" disabled={busy} onClick={() => save.mutate(undefined)}><Save />저장</Button>
            {r.status === 'DRAFT' ? <Button disabled={busy} onClick={() => save.mutate('submit')}><Send />저장하고 제출</Button> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TextSection({ label, placeholder, value, edit, onChange }: { label: string; placeholder: string; value: string; edit: boolean; onChange: (v: string) => void }) {
  const id = `wr-${label}`;
  if (!edit && !value.trim()) return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base"><label htmlFor={id}>{label}</label></CardTitle></CardHeader>
      <CardContent>
        {edit ? (
          <Textarea id={id} rows={5} maxLength={20_000} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <p id={id} className="whitespace-pre-wrap text-sm leading-relaxed">{value}</p>
        )}
      </CardContent>
    </Card>
  );
}

function ItemEditor({ item, index, last, onChange, onMove, onRemove }: {
  item: ItemDraft;
  index: number;
  last: boolean;
  onChange: (p: Partial<ItemDraft>) => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
}) {
  const value = parseNum(item.value);
  const prev = parseNum(item.prevValue);
  const manual = parseNum(item.changePct);
  const auto = value !== null && prev !== null && !Number.isNaN(value) && !Number.isNaN(prev) && (prev !== 0 || value === 0);
  const change = computeChange({
    value: Number.isNaN(value) ? null : value,
    prevValue: Number.isNaN(prev) ? null : prev,
    changePct: Number.isNaN(manual) ? null : manual,
    direction: item.direction,
  });
  const n = index + 1;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" data-testid="work-item-editor">
      <div className="flex items-center gap-2">
        <span className="w-5 shrink-0 text-center text-xs text-muted-foreground">{n}</span>
        <Input aria-label={`${n}번 업무명`} placeholder="업무명 (예: 인스타 광고 집행)" value={item.title} maxLength={200} onChange={(e) => onChange({ title: e.target.value })} />
        <Button size="icon" variant="ghost" aria-label={`${n}번 위로`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
        <Button size="icon" variant="ghost" aria-label={`${n}번 아래로`} disabled={last} onClick={() => onMove(1)}><ArrowDown /></Button>
        <Button size="icon" variant="ghost" aria-label={`${n}번 업무 삭제`} onClick={onRemove}><X /></Button>
      </div>
      <Textarea aria-label={`${n}번 업무 내용`} rows={2} placeholder="한 일·성과·메모" value={item.body} maxLength={5000} onChange={(e) => onChange({ body: e.target.value })} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <label className="col-span-2 space-y-1"><span className="text-[11px] text-muted-foreground">지표</span><Input aria-label={`${n}번 지표명`} placeholder="지표 (예: 전환수)" value={item.metricName} maxLength={100} onChange={(e) => onChange({ metricName: e.target.value })} /></label>
        <label className="space-y-1"><span className="text-[11px] text-muted-foreground">단위</span><Input aria-label={`${n}번 단위`} placeholder="단위 (건·원·%)" value={item.unit} maxLength={30} onChange={(e) => onChange({ unit: e.target.value })} /></label>
        <label className="space-y-1"><span className="text-[11px] text-muted-foreground">지난 값</span><Input aria-label={`${n}번 지난 값`} inputMode="decimal" placeholder="지난 값" value={item.prevValue} onChange={(e) => onChange({ prevValue: e.target.value })} /></label>
        <label className="space-y-1"><span className="text-[11px] text-muted-foreground">이번 값</span><Input aria-label={`${n}번 이번 값`} inputMode="decimal" placeholder="이번 값" value={item.value} onChange={(e) => onChange({ value: e.target.value })} /></label>
        <label className="space-y-1"><span className="text-[11px] text-muted-foreground">판단 기준</span>
        <NativeSelect aria-label={`${n}번 판단 기준`} value={item.direction} onChange={(e) => onChange({ direction: e.target.value as MetricDirection })}>
          <option value="HIGHER">{METRIC_DIRECTION_LABELS.HIGHER}</option>
          <option value="LOWER">{METRIC_DIRECTION_LABELS.LOWER}</option>
        </NativeSelect></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {auto ? null : (
          <Input
            aria-label={`${n}번 변화율 직접 입력`}
            className="w-44"
            inputMode="decimal"
            placeholder="변화율 % 직접 (예: -5)"
            value={item.changePct}
            onChange={(e) => onChange({ changePct: e.target.value })}
          />
        )}
        <span className="text-xs text-muted-foreground">지난 대비</span>
        <ChangeBadge change={change} />
      </div>
    </div>
  );
}

function LinksSection({ links, edit, onChange }: { links: ReportLink[]; edit: boolean; onChange: (l: ReportLink[]) => void }) {
  if (!edit && links.length === 0) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="flex items-center gap-1.5 text-base"><Link2 className="size-4" />링크</CardTitle>
        {edit ? <Button size="sm" variant="outline" onClick={() => onChange([...links, { label: '', url: '' }])}><Plus />링크 추가</Button> : null}
      </CardHeader>
      <CardContent className="space-y-2">
        {links.length === 0 ? <p className="text-sm text-muted-foreground">결과물·대시보드·게시물 주소를 붙여 넣으세요.</p> : null}
        {links.map((l, i) =>
          edit ? (
            <div key={i} className="flex flex-col gap-2 sm:flex-row">
              <Input aria-label={`링크 ${i + 1} 이름`} className="sm:w-56" placeholder="이름 (예: 광고 대시보드)" value={l.label} maxLength={200} onChange={(e) => onChange(links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Input aria-label={`링크 ${i + 1} 주소`} placeholder="https://" value={l.url} maxLength={2000} onChange={(e) => onChange(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
              <Button size="icon" variant="ghost" aria-label={`링크 ${i + 1} 삭제`} onClick={() => onChange(links.filter((_, j) => j !== i))}><X /></Button>
            </div>
          ) : (
            <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-sm text-primary hover:underline">
              <ExternalLink className="size-3.5" />{l.label || l.url}
            </a>
          ),
        )}
      </CardContent>
    </Card>
  );
}

function AttachmentsSection({ report, queryKey }: { report: WorkReportDetail; queryKey: unknown[] }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const edit = report.canEdit;

  const upload = async (files: File[]) => {
    for (const f of files) {
      setUploading(f.name);
      try {
        await uploadDirect(f, { target: { targetType: 'WORK_REPORT', targetId: report.id } });
      } catch (e) {
        toast.error(`${f.name}: ${e instanceof Error ? e.message : '업로드 실패'}`);
      }
    }
    setUploading(null);
    // 첨부 목록만 새로 받는다 (작성 중인 내용은 유지)
    const fresh = await apiGet<WorkReportDetail>(`/work-reports/${report.id}`);
    qc.setQueryData<WorkReportDetail>(queryKey, (old) => (old ? { ...old, attachments: fresh.attachments } : fresh));
  };
  const del = useMutation({
    mutationFn: (fileId: string) => apiDelete(`/files/${fileId}`),
    onSuccess: (_r, fileId) => qc.setQueryData<WorkReportDetail>(queryKey, (old) => (old ? { ...old, attachments: old.attachments.filter((a) => a.id !== fileId) } : old)),
    onError: (e) => toast.error(e instanceof Error ? e.message : '삭제하지 못했습니다.'),
  });

  if (!edit && report.attachments.length === 0) return null;
  const images = report.attachments.filter((a) => a.isImage);
  const others = report.attachments.filter((a) => !a.isImage);
  return (
    <Card
      onDragOver={edit ? (e) => { e.preventDefault(); setDrag(true); } : undefined}
      onDragLeave={edit ? () => setDrag(false) : undefined}
      onDrop={edit ? (e) => { e.preventDefault(); setDrag(false); void upload([...e.dataTransfer.files]); } : undefined}
      className={cn(drag && 'ring-2 ring-primary')}
    >
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="flex items-center gap-1.5 text-base"><Paperclip className="size-4" />사진·첨부 파일</CardTitle>
        {edit ? (
          <>
            <input
              ref={input}
              type="file"
              multiple
              className="hidden"
              aria-label="사진·파일 선택"
              onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void upload(fs); }}
            />
            <Button size="sm" variant="outline" disabled={!!uploading} onClick={() => input.current?.click()}>
              <ImagePlus />{uploading ? `올리는 중… ${uploading}` : '사진·파일 올리기'}
            </Button>
          </>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {report.attachments.length === 0 ? <p className="text-sm text-muted-foreground">사진이나 파일을 여기로 끌어 놓거나 &lsquo;사진·파일 올리기&rsquo;를 누르세요.</p> : null}
        {images.length ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {images.map((a) => (
              <figure key={a.id} className="group relative overflow-hidden rounded-md border border-border bg-muted/30">
                <a href={`${a.url}`} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${a.url}`} alt={a.originalName} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                </a>
                <figcaption className="truncate px-2 py-1 text-xs text-muted-foreground">{a.originalName}</figcaption>
                {edit ? (
                  <Button size="icon" variant="secondary" className="absolute right-1 top-1 size-7 opacity-90" aria-label={`${a.originalName} 삭제`} onClick={() => del.mutate(a.id)}><X /></Button>
                ) : null}
              </figure>
            ))}
          </div>
        ) : null}
        {others.map((a) => (
          <div key={a.id} className="flex items-center gap-2 text-sm">
            <FileText className="size-4 text-muted-foreground" />
            <a href={a.url} className="truncate text-primary hover:underline">{a.originalName}</a>
            {edit ? <Button size="icon" variant="ghost" className="size-7" aria-label={`${a.originalName} 삭제`} onClick={() => del.mutate(a.id)}><X /></Button> : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function CommentsSection({ report, queryKey }: { report: WorkReportDetail; queryKey: unknown[] }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => apiPost(`/work-reports/${report.id}/comments`, { body }),
    onSuccess: async () => {
      setBody('');
      const fresh = await apiGet<WorkReportDetail>(`/work-reports/${report.id}`);
      qc.setQueryData<WorkReportDetail>(queryKey, (old) => (old ? { ...old, comments: fresh.comments } : fresh));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : '등록하지 못했습니다.'),
  });
  const del = useMutation({
    mutationFn: (cid: string) => apiDelete(`/work-reports/${report.id}/comments/${cid}`),
    onSuccess: (_r, cid) => qc.setQueryData<WorkReportDetail>(queryKey, (old) => (old ? { ...old, comments: old.comments.filter((c) => c.id !== cid) } : old)),
  });
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">코멘트 {report.comments.length ? report.comments.length : ''}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {report.comments.map((c) => (
          <div key={c.id} className="flex gap-2">
            <Avatar name={c.author.name} src={c.author.avatarUrl} className="size-7" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium">{c.author.name}</span>
                <span className="text-muted-foreground">{formatDateTime(c.createdAt)}</span>
                {c.canDelete ? <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => del.mutate(c.id)}>삭제</button> : null}
              </div>
              <p className="whitespace-pre-wrap text-sm">{c.body}</p>
            </div>
          </div>
        ))}
        {report.status === 'DRAFT' && report.canEdit ? (
          <p className="text-xs text-muted-foreground">제출하면 매니저가 보고를 보고 코멘트를 남길 수 있습니다.</p>
        ) : null}
        <div className="flex gap-2">
          <Textarea aria-label="코멘트" rows={2} placeholder="코멘트 남기기" value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
          <Button className="self-end" disabled={!body.trim() || add.isPending} onClick={() => add.mutate()}>등록</Button>
        </div>
      </CardContent>
    </Card>
  );
}
