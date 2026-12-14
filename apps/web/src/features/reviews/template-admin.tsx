'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowDown, ArrowUp, ChevronRight, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { DEFAULT_RATING_LABELS, KIND_LABELS, newQuestion, newSection, QUESTION_TYPE_LABELS, templateProblems } from './review-utils';
import type { QuestionType, ReviewKind, ReviewTemplate, TemplateQuestion, TemplateSection, TemplateSnapshot } from './types';

const onErr = (e: unknown) => toast.error((e as Error).message);

export function TemplatesList() {
  const qc = useQueryClient();
  const [archived, setArchived] = useState(false);
  const q = useQuery({ queryKey: ['reviews', 'templates', archived], queryFn: () => apiGet<ReviewTemplate[]>('/reviews/templates', { archived: archived ? '1' : undefined }) });
  const toggle = useMutation({
    mutationFn: (t: ReviewTemplate) => apiPost(`/reviews/templates/${t.id}/${t.archivedAt ? 'restore' : 'archive'}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reviews', 'templates'] }),
    onError: onErr,
  });
  return (
    <>
      <PageHeader title="평가 양식" description="섹션과 질문(등급·역량·서술·OKR 결과)으로 평가서를 구성합니다. 주기는 시작 시점의 양식을 복사해 쓰므로 양식을 고쳐도 진행 중인 평가에는 영향이 없습니다." actions={<Button asChild><Link href="/admin/reviews/templates/new"><Plus />새 양식</Link></Button>} />
      <Tabs value={archived ? 'archived' : 'active'} onValueChange={(v) => setArchived(v === 'archived')}>
        <TabsList><TabsTrigger value="active" noPanel>사용 중</TabsTrigger><TabsTrigger value="archived" noPanel>보관됨</TabsTrigger></TabsList>
      </Tabs>
      <div className="mt-4">
        {q.error ? <ErrorState error={q.error} /> : !q.data ? <LoadingRows /> : q.data.length === 0 ? (
          <EmptyState title="양식이 없습니다" description="양식 없이 주기를 만들면 기본 평가 양식이 쓰입니다." />
        ) : (
          <ul className="space-y-2">
            {q.data.map((t) => (
              <li key={t.id}>
                <Card className="flex flex-wrap items-center gap-3 p-4">
                  <Link href={`/admin/reviews/templates/${t.id}`} className="min-w-0 flex-1 hover:underline">
                    <p className="font-medium">{t.name}</p>
                    <p className="text-xs text-muted-foreground">섹션 {t.sections.length}개 · 질문 {t.sections.reduce((a, s) => a + s.questions.length, 0)}개 · 사용한 주기 {t.cycleCount ?? 0}개 · 수정 {formatDate(t.updatedAt)}</p>
                  </Link>
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(t)}>{t.archivedAt ? <><RotateCcw />복원</> : <><Archive />보관</>}</Button>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

const KINDS: ReviewKind[] = ['SELF', 'PEER', 'MANAGER'];

function QuestionEditor({ q, onChange, onRemove, onMove }: { q: TemplateQuestion; onChange: (q: TemplateQuestion) => void; onRemove: () => void; onMove: (d: -1 | 1) => void }) {
  const kinds = q.kinds?.length ? q.kinds : KINDS;
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{QUESTION_TYPE_LABELS[q.type]}</Badge>
        <Input aria-label="질문 제목" className="min-w-48 flex-1" placeholder="질문" value={q.title} onChange={(e) => onChange({ ...q, title: e.target.value })} maxLength={500} />
        {q.type !== 'OKR' && (
          <label className="flex items-center gap-1 text-xs"><Checkbox checked={!!q.required} onCheckedChange={(c) => onChange({ ...q, required: !!c })} aria-label="필수" />필수</label>
        )}
        <Button type="button" size="icon-sm" variant="ghost" aria-label="위로" onClick={() => onMove(-1)}><ArrowUp /></Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="아래로" onClick={() => onMove(1)}><ArrowDown /></Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="질문 삭제" onClick={onRemove}><Trash2 /></Button>
      </div>
      <Input aria-label="설명" placeholder="설명 (선택)" value={q.description ?? ''} onChange={(e) => onChange({ ...q, description: e.target.value })} maxLength={2000} />
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="text-muted-foreground">대상 평가</span>
        {KINDS.map((k) => (
          <label key={k} className="flex items-center gap-1">
            <Checkbox
              checked={kinds.includes(k)}
              aria-label={KIND_LABELS[k]}
              onCheckedChange={(c) => {
                const next = c ? [...new Set([...kinds, k])] : kinds.filter((x) => x !== k);
                if (next.length) onChange({ ...q, kinds: next.length === KINDS.length ? undefined : next });
              }}
            />
            {KIND_LABELS[k]}
          </label>
        ))}
      </div>
      {q.type === 'RATING' && (
        <div className="grid grid-cols-5 gap-1">
          {(q.scaleLabels ?? DEFAULT_RATING_LABELS).map((l, i) => (
            <Input key={i} aria-label={`${i + 1}점 라벨`} value={l} maxLength={40} onChange={(e) => {
              const labels = [...(q.scaleLabels ?? DEFAULT_RATING_LABELS)];
              labels[i] = e.target.value;
              onChange({ ...q, scaleLabels: labels });
            }} />
          ))}
        </div>
      )}
      {q.type === 'COMPETENCY' && (
        <Field label="역량 (줄마다 하나)" htmlFor={`comp-${q.id}`}>
          <Textarea id={`comp-${q.id}`} rows={3} value={(q.competencies ?? []).join('\n')} onChange={(e) => onChange({ ...q, competencies: e.target.value.split('\n') })} />
        </Field>
      )}
      {q.type === 'OKR' && <p className="text-xs text-muted-foreground">평가 기간 동안 피평가자의 목표·핵심 결과 진행률을 읽기 전용으로 보여 줍니다.</p>}
    </div>
  );
}

function move<T>(list: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** 양식 편집기 (새 양식은 기본 양식에서 시작) */
export function TemplateEditor({ id }: { id?: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const src = useQuery({
    queryKey: ['reviews', 'template', id ?? 'default'],
    queryFn: () => (id ? apiGet<ReviewTemplate>(`/reviews/templates/${id}`) : apiGet<TemplateSnapshot>('/reviews/templates/default')),
  });
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [ratingLabels, setRatingLabels] = useState<string[]>(DEFAULT_RATING_LABELS);
  const [sections, setSections] = useState<TemplateSection[]>([]);
  const [newType, setNewType] = useState<QuestionType>('RATING');
  useEffect(() => {
    if (!src.data) return;
    const d = src.data as ReviewTemplate & TemplateSnapshot;
    setName(id ? d.name : '');
    setDescription(d.description ?? '');
    setRatingLabels(d.ratingLabels);
    setSections(d.sections);
  }, [src.data, id]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name, description, ratingLabels,
        sections: sections.map((s) => ({ ...s, questions: s.questions.map((q) => (q.type === 'COMPETENCY' ? { ...q, competencies: (q.competencies ?? []).map((c) => c.trim()).filter(Boolean) } : q)) })),
      };
      return id ? apiPut<ReviewTemplate>(`/reviews/templates/${id}`, body) : apiPost<ReviewTemplate>('/reviews/templates', body);
    },
    onSuccess: (t) => {
      toast.success('양식을 저장했습니다.');
      qc.invalidateQueries({ queryKey: ['reviews', 'templates'] });
      if (!id) router.push(`/admin/reviews/templates/${t.id}`);
    },
    onError: onErr,
  });
  if (src.error) return <ErrorState error={src.error} />;
  if (!src.data) return <LoadingRows />;
  const problems = templateProblems({ name, sections });
  const setSection = (i: number, s: TemplateSection) => setSections((x) => x.map((y, j) => (j === i ? s : y)));

  return (
    <div className="space-y-5">
      <PageHeader
        title={id ? '양식 편집' : '새 평가 양식'}
        actions={<Button onClick={() => (problems.length ? toast.error(problems[0]) : save.mutate())} loading={save.isPending}><Save />저장</Button>}
      />
      <Card className="space-y-4 p-4">
        <Field label="양식 이름" htmlFor="tpl-name"><Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="2026 정기 평가 양식" /></Field>
        <Field label="설명 (선택)" htmlFor="tpl-desc"><Textarea id="tpl-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></Field>
        <div>
          <p className="mb-1 text-sm font-medium">종합 등급 라벨 (1~5)</p>
          <div className="grid grid-cols-5 gap-1">
            {ratingLabels.map((l, i) => <Input key={i} aria-label={`종합 ${i + 1}점 라벨`} value={l} maxLength={40} onChange={(e) => setRatingLabels((x) => x.map((y, j) => (j === i ? e.target.value : y)))} />)}
          </div>
        </div>
      </Card>
      {sections.map((s, i) => (
        <Card key={s.id} className="space-y-3 p-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tabular-nums">{i + 1}</span>
            <Input aria-label="섹션 제목" className="flex-1" placeholder="섹션 제목" value={s.title} onChange={(e) => setSection(i, { ...s, title: e.target.value })} maxLength={200} />
            <Button size="icon-sm" variant="ghost" aria-label="섹션 위로" onClick={() => setSections((x) => move(x, i, -1))}><ArrowUp /></Button>
            <Button size="icon-sm" variant="ghost" aria-label="섹션 아래로" onClick={() => setSections((x) => move(x, i, 1))}><ArrowDown /></Button>
            <Button size="icon-sm" variant="ghost" aria-label="섹션 삭제" onClick={() => setSections((x) => x.filter((_, j) => j !== i))}><Trash2 /></Button>
          </div>
          {s.questions.map((q, qi) => (
            <QuestionEditor
              key={q.id}
              q={q}
              onChange={(nq) => setSection(i, { ...s, questions: s.questions.map((x, j) => (j === qi ? nq : x)) })}
              onRemove={() => setSection(i, { ...s, questions: s.questions.filter((_, j) => j !== qi) })}
              onMove={(d) => setSection(i, { ...s, questions: move(s.questions, qi, d) })}
            />
          ))}
          <div className="flex gap-2">
            <NativeSelect aria-label="추가할 질문 유형" className="w-auto" value={newType} onChange={(e) => setNewType(e.target.value as QuestionType)}>
              {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
            </NativeSelect>
            <Button size="sm" variant="outline" onClick={() => setSection(i, { ...s, questions: [...s.questions, newQuestion(newType)] })}><Plus />질문 추가</Button>
          </div>
        </Card>
      ))}
      <Button variant="outline" onClick={() => setSections((x) => [...x, newSection()])}><Plus />섹션 추가</Button>
      {problems.length > 0 && <ul className="list-disc pl-5 text-xs text-muted-foreground">{problems.slice(0, 5).map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}
