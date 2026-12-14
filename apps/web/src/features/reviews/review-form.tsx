'use client';
import { useMutation } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { apiPut } from '@/lib/api';
import { answerProgress, cleanAnswers, KIND_LABELS, sectionsFor } from './review-utils';
import type { Answers, OkrObjective, ReviewDoc, ReviewKind, TemplateSnapshot } from './types';
import { OkrBlock, RatingInput } from './ui';

const AUTOSAVE_MS = 1200;

/**
 * 평가서 작성 폼. 입력을 멈추면 자동으로 임시 저장(submit 없이 PUT)하고, 제출하면 더 이상 수정할 수 없다.
 * withOverall: 매니저 평가의 종합 등급 입력
 */
export function ReviewForm({
  template, kind, okr, initial, saveUrl, withOverall, onSubmitted,
}: {
  template: TemplateSnapshot;
  kind: ReviewKind;
  okr: OkrObjective[];
  initial: ReviewDoc | null;
  saveUrl: string;
  withOverall?: boolean;
  onSubmitted: () => void;
}) {
  const [answers, setAnswers] = useState<Answers>(initial?.answers ?? {});
  const [overall, setOverall] = useState<number | undefined>(initial?.overallRating ?? undefined);
  const [savedAt, setSavedAt] = useState<string | null>(initial?.updatedAt ?? null);
  const [dirty, setDirty] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = useMutation({
    mutationFn: (submit: boolean) => apiPut<ReviewDoc>(saveUrl, { answers: cleanAnswers(answers), overallRating: withOverall ? overall ?? null : undefined, submit }),
    onSuccess: (doc, submit) => {
      setSavedAt(doc.updatedAt);
      setDirty(false);
      if (submit) {
        toast.success(`${KIND_LABELS[kind]}를 제출했습니다.`);
        onSubmitted();
      }
    },
    onError: (e) => toast.error((e as Error).message),
  });

  // 자동 임시 저장
  useEffect(() => {
    if (!dirty) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save.mutate(false), AUTOSAVE_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, overall, dirty]);

  const set = (id: string, v: Answers[string] | undefined) => {
    setAnswers((a) => {
      const next = { ...a };
      if (v === undefined) delete next[id];
      else next[id] = v;
      return next;
    });
    setDirty(true);
  };
  const progress = answerProgress(template, kind, answers);
  const blockers = [...progress.missing.map((m) => `필수: ${m}`), ...(withOverall && !overall ? ['종합 등급'] : [])];

  const submit = () => {
    if (blockers.length) {
      toast.error(`아직 답하지 않은 항목이 있습니다: ${blockers.join(', ')}`);
      return;
    }
    if (!window.confirm('제출하면 수정할 수 없습니다. 제출할까요?')) return;
    if (timer.current) clearTimeout(timer.current);
    save.mutate(true);
  };

  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {sectionsFor(template, kind).map((s) => (
        <fieldset key={s.id} className="space-y-4 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-semibold">{s.title}</legend>
          {s.description && <p className="text-[13px] text-muted-foreground">{s.description}</p>}
          {s.questions.map((q) => {
            if (q.type === 'OKR') return <OkrBlock key={q.id} okr={okr} title={q.title} />;
            const label = `${q.title}${q.required ? ' *' : ''}`;
            return (
              <div key={q.id} className="space-y-1.5">
                <p className="text-sm font-medium" id={`q-${q.id}`}>{label}</p>
                {q.description && <p className="text-[13px] text-muted-foreground">{q.description}</p>}
                {q.type === 'RATING' && (
                  <RatingInput name={q.title} labels={q.scaleLabels ?? template.ratingLabels} value={answers[q.id] as number | undefined} onChange={(v) => set(q.id, v)} />
                )}
                {q.type === 'TEXT' && (
                  <Textarea aria-labelledby={`q-${q.id}`} rows={4} maxLength={5000} value={(answers[q.id] as string | undefined) ?? ''} onChange={(e) => set(q.id, e.target.value)} />
                )}
                {q.type === 'COMPETENCY' && (
                  <div className="space-y-2">
                    {(q.competencies ?? []).map((c) => {
                      const cur = (answers[q.id] as Record<string, number> | undefined) ?? {};
                      return (
                        <div key={c} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                          <span className="w-32 shrink-0 text-sm">{c}</span>
                          <RatingInput name={`${q.title} - ${c}`} labels={template.ratingLabels} value={cur[c]} onChange={(v) => set(q.id, { ...cur, [c]: v })} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      {withOverall && (
        <fieldset className="space-y-2 rounded-lg border-2 border-foreground/20 p-4">
          <legend className="px-1 text-sm font-semibold">종합 등급 *</legend>
          <RatingInput name="종합 등급" labels={template.ratingLabels} value={overall} onChange={(v) => { setOverall(v); setDirty(true); }} />
          <p className="text-xs text-muted-foreground">보정 단계에서 인사 담당자가 조정할 수 있으며, 결과 공개 후 본인에게 보입니다.</p>
        </fieldset>
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background py-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {progress.done}/{progress.total} 답변 · {save.isPending && !save.variables ? '저장 중…' : dirty ? '변경 사항 있음' : savedAt ? `임시 저장됨 ${new Date(savedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}` : '아직 저장하지 않음'}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}>임시 저장</Button>
          <Button type="submit" loading={save.isPending && save.variables === true}><Send />제출</Button>
        </div>
      </div>
    </form>
  );
}
