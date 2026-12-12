'use client';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { emptyAnswer, missingRequired, moveItem, toSubmitPayload } from './survey-utils';
import type { Answer, SurveyQuestion } from './types';

export function initialAnswers(questions: SurveyQuestion[], mine?: Answer[] | null): Record<string, Answer> {
  const byQ = new Map((mine ?? []).map((a) => [a.questionId, a]));
  return Object.fromEntries(questions.map((q) => [q.id, byQ.get(q.id) ?? emptyAnswer(q)]));
}

/**
 * 응답 양식 (모바일 우선: 큰 터치 영역, 한 열). preview 이면 제출 버튼 대신 안내만.
 */
export function RespondForm({
  questions, initial, onSubmit, submitting, submitLabel = '제출', preview = false, disabled = false,
}: {
  questions: SurveyQuestion[];
  initial?: Answer[] | null;
  onSubmit?: (body: ReturnType<typeof toSubmitPayload>) => void;
  submitting?: boolean;
  submitLabel?: string;
  preview?: boolean;
  disabled?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => initialAnswers(questions, initial));
  const [missing, setMissing] = useState<string[]>([]);
  const set = (id: string, patch: Partial<Answer>) => setAnswers((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { questionId: id, optionIds: [], otherText: null, text: null, number: null, date: null }), ...patch } }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (preview || !onSubmit) return;
    const m = missingRequired(questions, answers);
    setMissing(m);
    if (m.length) {
      document.getElementById(`sq-${m[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    onSubmit(toSubmitPayload(questions, answers));
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {questions.map((q, i) => (
        <fieldset key={q.id} id={`sq-${q.id}`} disabled={disabled} className={cn('rounded-lg border border-border p-4', missing.includes(q.id) && 'border-red-500')}>
          <legend className="sr-only">{q.title}</legend>
          <p className="text-[15px] font-medium leading-snug">
            <span className="mr-1 text-muted-foreground tabular-nums">{i + 1}.</span>{q.title}
            {q.required && <span className="ml-1 text-red-600" aria-label="필수">*</span>}
          </p>
          {q.description && <p className="mt-1 text-sm text-muted-foreground whitespace-pre-line">{q.description}</p>}
          <div className="mt-3">
            <QuestionInput q={q} a={answers[q.id]} set={(p) => set(q.id, p)} />
          </div>
          {missing.includes(q.id) && <p className="mt-2 text-sm text-red-600" role="alert">필수 문항입니다.</p>}
        </fieldset>
      ))}
      {preview ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">미리보기입니다. 응답은 저장되지 않습니다.</p>
      ) : onSubmit && !disabled ? (
        <Button type="submit" className="h-11 w-full sm:w-auto" disabled={submitting}>{submitting ? '제출 중…' : submitLabel}</Button>
      ) : null}
    </form>
  );
}

function QuestionInput({ q, a, set }: { q: SurveyQuestion; a: Answer | undefined; set: (p: Partial<Answer>) => void }) {
  const ans = a ?? emptyAnswer(q);
  switch (q.type) {
    case 'SINGLE_CHOICE':
    case 'MULTI_CHOICE': {
      const multi = q.type === 'MULTI_CHOICE';
      const otherOn = ans.otherText !== null;
      const toggle = (id: string) => {
        if (multi) set({ optionIds: ans.optionIds.includes(id) ? ans.optionIds.filter((x) => x !== id) : [...ans.optionIds, id] });
        else set({ optionIds: [id], otherText: null });
      };
      return (
        <div className="space-y-2" role={multi ? 'group' : 'radiogroup'} aria-label={q.title}>
          {q.options.map((o) => {
            const on = ans.optionIds.includes(o.id);
            return (
              <label key={o.id} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 text-sm transition-colors', on && 'border-foreground bg-muted/50')}>
                <input type={multi ? 'checkbox' : 'radio'} name={q.id} checked={on} onChange={() => toggle(o.id)} className="size-4 accent-foreground" />
                <span>{o.label}</span>
              </label>
            );
          })}
          {q.allowOther && (
            <div className={cn('rounded-md border border-border px-3 py-2', otherOn && 'border-foreground bg-muted/50')}>
              <label className="flex min-h-7 cursor-pointer items-center gap-3 text-sm">
                <input
                  type={multi ? 'checkbox' : 'radio'} name={q.id} checked={otherOn} className="size-4 accent-foreground"
                  onChange={() => (multi ? set({ otherText: otherOn ? null : '' }) : set({ optionIds: [], otherText: '' }))}
                />
                <span>기타</span>
              </label>
              {otherOn && <Input className="mt-2" value={ans.otherText ?? ''} maxLength={500} onChange={(e) => set({ otherText: e.target.value })} placeholder="직접 입력" aria-label="기타 직접 입력" />}
            </div>
          )}
        </div>
      );
    }
    case 'TEXT':
      return <Input value={ans.text ?? ''} maxLength={500} onChange={(e) => set({ text: e.target.value })} aria-label={q.title} placeholder="답변 입력" />;
    case 'LONG_TEXT':
      return <Textarea rows={4} value={ans.text ?? ''} maxLength={5000} onChange={(e) => set({ text: e.target.value })} aria-label={q.title} placeholder="답변 입력" />;
    case 'SCALE': {
      const min = q.scaleMin ?? 1;
      const max = q.scaleMax ?? 5;
      const values = Array.from({ length: max - min + 1 }, (_, i) => min + i);
      return (
        <div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={q.title}>
            {values.map((v) => (
              <button
                key={v} type="button" role="radio" aria-checked={ans.number === v} onClick={() => set({ number: ans.number === v ? null : v })}
                className={cn('flex size-10 items-center justify-center rounded-md border border-border text-sm tabular-nums transition-colors', ans.number === v ? 'border-foreground bg-foreground text-background' : 'hover:bg-muted')}
              >{v}</button>
            ))}
          </div>
          {(q.scaleMinLabel || q.scaleMaxLabel) && (
            <div className="mt-1.5 flex justify-between text-xs text-muted-foreground"><span>{min} {q.scaleMinLabel}</span><span>{max} {q.scaleMaxLabel}</span></div>
          )}
        </div>
      );
    }
    case 'DATE':
      return <Input type="date" className="max-w-xs" value={ans.date ?? ''} onChange={(e) => set({ date: e.target.value || null })} aria-label={q.title} />;
    case 'RANKING': {
      const order = ans.optionIds.length === q.options.length ? ans.optionIds : q.options.map((o) => o.id);
      const label = new Map(q.options.map((o) => [o.id, o.label]));
      return (
        <ol className="space-y-1.5" aria-label={`${q.title} (위가 1위)`}>
          {order.map((id, idx) => (
            <li key={id} className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm">
              <span className="w-6 text-muted-foreground tabular-nums">{idx + 1}</span>
              <span className="flex-1">{label.get(id)}</span>
              <Button type="button" size="icon" variant="ghost" aria-label={`${label.get(id)} 위로`} disabled={idx === 0} onClick={() => set({ optionIds: moveItem(order, idx, idx - 1) })}><ArrowUp /></Button>
              <Button type="button" size="icon" variant="ghost" aria-label={`${label.get(id)} 아래로`} disabled={idx === order.length - 1} onClick={() => set({ optionIds: moveItem(order, idx, idx + 1) })}><ArrowDown /></Button>
            </li>
          ))}
        </ol>
      );
    }
  }
}
