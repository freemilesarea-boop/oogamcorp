'use client';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, Copy, Eye, GripVertical, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/misc';
import { apiPatch, apiPost } from '@/lib/api';
import { useDepartments } from '@/lib/directory';
import { cn } from '@/lib/utils';
import { RespondForm } from './respond-form';
import {
  changeType, emptyQuestion, freeTextWarning, fromLocalInput, fromQuestion, hasOptions, moveItem, newKey, toLocalInput, toPayloadQuestion, validateDraft, type DraftQuestion,
} from './survey-utils';
import {
  ANONYMITY_LABELS, AUDIENCE_LABELS, QUESTION_TYPE_LABELS, RESULTS_VISIBILITY_LABELS,
  type Anonymity, type Audience, type QuestionType, type ResultsVisibility, type SurveyDetail, type SurveyQuestion,
} from './types';

interface Draft {
  title: string;
  description: string;
  audience: Exclude<Audience, 'ANNOUNCEMENT'>;
  audienceDeptIds: string[];
  audienceUserIds: string[];
  anonymity: Anonymity;
  opensAt: string;
  closesAt: string;
  allowEdit: boolean;
  resultsVisibility: ResultsVisibility;
  questions: DraftQuestion[];
}

function fromSurvey(s: SurveyDetail | null): Draft {
  if (!s) {
    return {
      title: '', description: '', audience: 'ALL', audienceDeptIds: [], audienceUserIds: [], anonymity: 'NAMED', opensAt: '', closesAt: '',
      allowEdit: false, resultsVisibility: 'AFTER_CLOSE', questions: [emptyQuestion('SINGLE_CHOICE')],
    };
  }
  return {
    title: s.title, description: s.description ?? '', audience: s.audience === 'ANNOUNCEMENT' ? 'ALL' : s.audience,
    audienceDeptIds: s.audienceDepartments.map((d) => d.id), audienceUserIds: s.audienceUsers?.map((u) => u.id) ?? [],
    anonymity: s.anonymity, opensAt: toLocalInput(s.opensAt), closesAt: toLocalInput(s.closesAt), allowEdit: s.allowEdit, resultsVisibility: s.resultsVisibility,
    questions: s.questions.map(fromQuestion),
  };
}

/** 설문 만들기·수정(작성 중일 때만 전체 수정). 문항은 끌어서 또는 위/아래 버튼으로 순서를 바꾼다 */
export function SurveyBuilder({ survey }: { survey: SurveyDetail | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: departments = [] } = useDepartments();
  const [d, setD] = useState<Draft>(() => fromSurvey(survey));
  const [preview, setPreview] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const setQ = (key: string, patch: Partial<DraftQuestion>) => setD((p) => ({ ...p, questions: p.questions.map((q) => (q.key === key ? { ...q, ...patch } : q)) }));
  const warning = freeTextWarning(d.anonymity, d.questions);

  const payload = () => ({
    title: d.title.trim(),
    description: d.description.trim() || null,
    audience: d.audience,
    audienceDeptIds: d.audience === 'DEPARTMENTS' ? d.audienceDeptIds : [],
    audienceUserIds: d.audience === 'USERS' ? d.audienceUserIds : [],
    anonymity: d.anonymity,
    opensAt: fromLocalInput(d.opensAt),
    closesAt: fromLocalInput(d.closesAt),
    allowEdit: d.anonymity === 'ANONYMOUS' ? false : d.allowEdit,
    resultsVisibility: d.resultsVisibility,
    questions: d.questions.map(toPayloadQuestion),
  });

  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      const s = survey ? await apiPatch<SurveyDetail>(`/surveys/${survey.id}`, payload()) : await apiPost<SurveyDetail>('/surveys', payload());
      if (publish) return apiPost<SurveyDetail>(`/surveys/${s.id}/publish`);
      return s;
    },
    onSuccess: (s, publish) => {
      toast.success(publish ? '설문을 시작했습니다. 대상자에게 알림을 보냈습니다.' : '임시 저장했습니다.');
      void qc.invalidateQueries({ queryKey: ['surveys'] });
      router.push(`/admin/surveys/${s.id}`);
    },
    onError: (e) => setErrors([(e as Error).message]),
  });

  const submit = (publish: boolean) => {
    const errs = validateDraft(d, publish);
    if (d.audience === 'DEPARTMENTS' && !d.audienceDeptIds.length) errs.push('대상 부서를 선택하세요.');
    if (d.audience === 'USERS' && !d.audienceUserIds.length) errs.push('대상 사용자를 선택하세요.');
    setErrors(errs);
    if (!errs.length) save.mutate(publish);
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setD((p) => {
      const from = p.questions.findIndex((q) => q.key === e.active.id);
      const to = p.questions.findIndex((q) => q.key === e.over!.id);
      return { ...p, questions: arrayMove(p.questions, from, to) };
    });
  };

  const previewQuestions: SurveyQuestion[] = useMemo(() => d.questions.map((q, i) => {
    const p = toPayloadQuestion(q);
    return {
      id: q.key, order: i, type: q.type, title: p.title || `${i + 1}번 문항`, description: p.description, required: q.required,
      scaleMin: p.scaleMin ?? null, scaleMax: p.scaleMax ?? null, scaleMinLabel: p.scaleMinLabel ?? null, scaleMaxLabel: p.scaleMaxLabel ?? null,
      allowOther: p.allowOther, options: p.options.map((o, j) => ({ id: `${q.key}-${j}`, order: j, label: o.label })),
    };
  }), [d.questions]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setPreview((v) => !v)}>{preview ? <><Pencil />편집으로</> : <><Eye />미리보기</>}</Button>
      </div>

      {preview ? (
        <Card>
          <CardHeader>
            <CardTitle>{d.title || '제목 없음'}</CardTitle>
            {d.description && <p className="text-sm text-muted-foreground whitespace-pre-line">{d.description}</p>}
          </CardHeader>
          <CardContent><RespondForm key={JSON.stringify(previewQuestions.map((q) => q.id))} questions={previewQuestions} preview /></CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle>기본 정보</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <Field label="제목" htmlFor="sv-title"><Input id="sv-title" value={d.title} maxLength={200} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="예: 2026 하반기 사내 만족도 조사" /></Field>
              <Field label="설명 (선택)" htmlFor="sv-desc"><Textarea id="sv-desc" rows={3} value={d.description} maxLength={5000} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="대상" htmlFor="sv-aud">
                  <NativeSelect id="sv-aud" value={d.audience} onChange={(e) => setD({ ...d, audience: e.target.value as Draft['audience'] })}>
                    {(['ALL', 'DEPARTMENTS', 'USERS'] as const).map((k) => <option key={k} value={k}>{AUDIENCE_LABELS[k]}</option>)}
                  </NativeSelect>
                </Field>
                <Field label="응답 방식" htmlFor="sv-anon">
                  <NativeSelect id="sv-anon" value={d.anonymity} onChange={(e) => setD({ ...d, anonymity: e.target.value as Anonymity, allowEdit: e.target.value === 'ANONYMOUS' ? false : d.allowEdit })}>
                    {(['NAMED', 'ANONYMOUS'] as const).map((k) => <option key={k} value={k}>{ANONYMITY_LABELS[k]}</option>)}
                  </NativeSelect>
                </Field>
              </div>
              {d.audience === 'DEPARTMENTS' && (
                <div className="space-y-1.5">
                  <Label>대상 부서</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {departments.map((dep) => {
                      const on = d.audienceDeptIds.includes(dep.id);
                      return (
                        <button key={dep.id} type="button" aria-pressed={on} onClick={() => setD({ ...d, audienceDeptIds: on ? d.audienceDeptIds.filter((x) => x !== dep.id) : [...d.audienceDeptIds, dep.id] })}
                          className={cn('rounded-full border border-border px-3 py-1 text-sm', on && 'border-foreground bg-foreground text-background')}>{dep.name}</button>
                      );
                    })}
                  </div>
                </div>
              )}
              {d.audience === 'USERS' && (
                <div className="space-y-1.5"><Label>대상 사용자</Label><UserPicker value={d.audienceUserIds} onChange={(ids) => setD({ ...d, audienceUserIds: ids })} /></div>
              )}
              {d.anonymity === 'ANONYMOUS' && (
                <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                  익명 설문은 응답과 응답자를 연결하지 않고 저장합니다. 그래서 마감 전 응답 수정은 할 수 없고, 응답이 3명 이상일 때만 결과가 공개됩니다(작성자 포함).
                </p>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="시작 (비우면 바로 시작)" htmlFor="sv-open"><Input id="sv-open" type="datetime-local" value={d.opensAt} onChange={(e) => setD({ ...d, opensAt: e.target.value })} /></Field>
                <Field label="마감 (비우면 직접 마감)" htmlFor="sv-close" hint="마감 24시간 전에 미응답자에게 알림을 보냅니다."><Input id="sv-close" type="datetime-local" value={d.closesAt} onChange={(e) => setD({ ...d, closesAt: e.target.value })} /></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="결과 공개" htmlFor="sv-vis">
                  <NativeSelect id="sv-vis" value={d.resultsVisibility} onChange={(e) => setD({ ...d, resultsVisibility: e.target.value as ResultsVisibility })}>
                    {(Object.keys(RESULTS_VISIBILITY_LABELS) as ResultsVisibility[]).map((k) => <option key={k} value={k}>{RESULTS_VISIBILITY_LABELS[k]}</option>)}
                  </NativeSelect>
                </Field>
                <div className="flex items-center gap-2 pt-6">
                  <Switch id="sv-edit" checked={d.anonymity === 'NAMED' && d.allowEdit} disabled={d.anonymity === 'ANONYMOUS'} onCheckedChange={(v) => setD({ ...d, allowEdit: v })} />
                  <Label htmlFor="sv-edit">마감 전까지 응답 수정 허용{d.anonymity === 'ANONYMOUS' ? ' (익명은 불가)' : ''}</Label>
                </div>
              </div>
            </CardContent>
          </Card>

          {warning && (
            <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200" role="note">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{warning}</span>
            </div>
          )}

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={d.questions.map((q) => q.key)} strategy={verticalListSortingStrategy}>
              <ol className="space-y-3">
                {d.questions.map((q, i) => (
                  <QuestionEditor
                    key={q.key} q={q} index={i} total={d.questions.length}
                    onChange={(p) => setQ(q.key, p)}
                    onMove={(to) => setD((p) => ({ ...p, questions: moveItem(p.questions, i, to) }))}
                    onDuplicate={() => setD((p) => ({ ...p, questions: [...p.questions.slice(0, i + 1), { ...q, key: newKey() }, ...p.questions.slice(i + 1)] }))}
                    onRemove={() => setD((p) => ({ ...p, questions: p.questions.filter((x) => x.key !== q.key) }))}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
          <Button variant="outline" onClick={() => setD({ ...d, questions: [...d.questions, emptyQuestion('SINGLE_CHOICE')] })} disabled={d.questions.length >= 50}><Plus />문항 추가</Button>
        </>
      )}

      {errors.length > 0 && (
        <ul className="space-y-0.5 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
          {errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        <Button variant="outline" onClick={() => router.back()}>취소</Button>
        <Button variant="secondary" onClick={() => submit(false)} loading={save.isPending}>임시 저장</Button>
        <Button onClick={() => submit(true)} loading={save.isPending}>{d.opensAt && new Date(d.opensAt) > new Date() ? '예약 시작' : '설문 시작'}</Button>
      </div>
    </div>
  );
}

function QuestionEditor({
  q, index, total, onChange, onMove, onDuplicate, onRemove,
}: {
  q: DraftQuestion; index: number; total: number;
  onChange: (p: Partial<DraftQuestion>) => void; onMove: (to: number) => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: q.key });
  const id = `sq-${q.key}`;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('rounded-lg border border-border bg-background p-4', isDragging && 'z-10 shadow-lg')} data-testid="survey-question-editor">
      <div className="mb-3 flex items-center gap-1">
        <button type="button" className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-muted" aria-label={`${index + 1}번 문항 끌어서 이동`} {...attributes} {...listeners}><GripVertical className="size-4" /></button>
        <span className="text-sm font-medium tabular-nums">{index + 1}번 문항</span>
        <div className="ml-auto flex items-center">
          <Button type="button" size="icon-sm" variant="ghost" aria-label="위로" disabled={index === 0} onClick={() => onMove(index - 1)}><ArrowUp /></Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="아래로" disabled={index === total - 1} onClick={() => onMove(index + 1)}><ArrowDown /></Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="복제" onClick={onDuplicate}><Copy /></Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="삭제" onClick={onRemove}><Trash2 /></Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
        <Input id={`${id}-title`} aria-label="질문" value={q.title} maxLength={500} onChange={(e) => onChange({ title: e.target.value })} placeholder="질문" />
        <NativeSelect aria-label="문항 유형" value={q.type} onChange={(e) => onChange(changeType(q, e.target.value as QuestionType))}>
          {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
        </NativeSelect>
      </div>
      <Input className="mt-2" aria-label="문항 설명" value={q.description} maxLength={2000} onChange={(e) => onChange({ description: e.target.value })} placeholder="설명 (선택)" />
      {hasOptions(q.type) && (
        <div className="mt-3 space-y-1.5">
          {q.options.map((o, j) => (
            <div key={j} className="flex items-center gap-1.5">
              <span className="w-5 text-xs text-muted-foreground tabular-nums">{q.type === 'RANKING' ? j + 1 : '•'}</span>
              <Input aria-label={`보기 ${j + 1}`} value={o} maxLength={300} onChange={(e) => onChange({ options: q.options.map((x, k) => (k === j ? e.target.value : x)) })} placeholder={`보기 ${j + 1}`} />
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`보기 ${j + 1} 삭제`} disabled={q.options.length <= 2} onClick={() => onChange({ options: q.options.filter((_, k) => k !== j) })}><X /></Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="button" size="sm" variant="ghost" disabled={q.options.length >= 30} onClick={() => onChange({ options: [...q.options, ''] })}><Plus />보기 추가</Button>
            {(q.type === 'SINGLE_CHOICE' || q.type === 'MULTI_CHOICE') && (
              <label className="flex items-center gap-2 text-sm"><Switch checked={q.allowOther} onCheckedChange={(v) => onChange({ allowOther: v })} />‘기타’ 직접 입력</label>
            )}
          </div>
        </div>
      )}
      {q.type === 'SCALE' && (
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <NativeSelect aria-label="척도 범위" value={q.scale} onChange={(e) => onChange({ scale: e.target.value as DraftQuestion['scale'] })}>
            <option value="1-5">1 – 5</option>
            <option value="0-10">0 – 10</option>
          </NativeSelect>
          <Input aria-label="최저 값 설명" value={q.scaleMinLabel} maxLength={50} onChange={(e) => onChange({ scaleMinLabel: e.target.value })} placeholder="최저 설명 (예: 매우 불만)" />
          <Input aria-label="최고 값 설명" value={q.scaleMaxLabel} maxLength={50} onChange={(e) => onChange({ scaleMaxLabel: e.target.value })} placeholder="최고 설명 (예: 매우 만족)" />
        </div>
      )}
      <label className="mt-3 flex items-center gap-2 text-sm"><Switch checked={q.required} onCheckedChange={(v) => onChange({ required: v })} aria-label="필수 응답" />필수</label>
    </li>
  );
}
