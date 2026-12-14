'use client';
import { toPercent } from '@oogam/shared';
import { Check, Target } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { KIND_LABELS, sectionsFor, STAGE_LABELS, STAGE_TONE, stageSteps, WRITE_STATUS_LABELS } from './review-utils';
import type { Answers, CycleStatus, OkrObjective, ReviewKind, TemplateQuestion, TemplateSnapshot, WriteStatus } from './types';

export function StageBadge({ status }: { status: CycleStatus }) {
  return <Badge variant={STAGE_TONE[status]}>{STAGE_LABELS[status]}</Badge>;
}

export function WriteBadge({ status }: { status: WriteStatus | 'DRAFT' | 'SUBMITTED' | null }) {
  const s = (status ?? 'NOT_STARTED') as WriteStatus;
  return <Badge variant={s === 'SUBMITTED' ? 'success' : s === 'DRAFT' ? 'warning' : 'muted'}>{WRITE_STATUS_LABELS[s]}</Badge>;
}

export function KindBadge({ kind }: { kind: ReviewKind }) {
  return <Badge variant="outline">{KIND_LABELS[kind]}</Badge>;
}

export function StageStepper({ cycle }: { cycle: { status: CycleStatus; peerEnabled: boolean; calibrationEnabled: boolean } }) {
  const steps = stageSteps(cycle);
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="평가 단계">
      {steps.map((s, i) => (
        <li key={s.stage} className="flex items-center gap-1.5">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5',
              s.state === 'current' && 'border-foreground bg-foreground text-background',
              s.state === 'done' && 'border-border text-muted-foreground',
              s.state === 'todo' && 'border-dashed border-border text-muted-foreground',
            )}
            aria-current={s.state === 'current' ? 'step' : undefined}
          >
            {s.state === 'done' && <Check className="size-3" />}
            {s.label}
          </span>
          {i < steps.length - 1 && <span className="text-muted-foreground">›</span>}
        </li>
      ))}
    </ol>
  );
}

/** 1~5 등급 선택 (라디오 그룹) */
export function RatingInput({ value, onChange, labels, disabled, name }: { value: number | undefined; onChange: (v: number) => void; labels: string[]; disabled?: boolean; name: string }) {
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-1.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n}점 ${labels[n - 1] ?? ''}`}
          disabled={disabled}
          onClick={() => onChange(n)}
          className={cn(
            'flex min-w-16 flex-col items-center rounded-md border px-2 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60',
            value === n ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted',
          )}
        >
          <span className="text-sm font-semibold tabular-nums">{n}</span>
          <span className="truncate">{labels[n - 1]}</span>
        </button>
      ))}
    </div>
  );
}

export function RatingPill({ value, labels }: { value: number | null | undefined; labels: string[] }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-sm">
      <span className="font-semibold tabular-nums">{value}</span>
      <span className="text-muted-foreground">{labels[value - 1]}</span>
    </span>
  );
}

function Bar({ value }: { value: number }) {
  const p = toPercent(value);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-foreground" style={{ width: `${p}%` }} />
      </div>
      <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{p}%</span>
    </div>
  );
}

/** OKR 결과 블록 (읽기 전용) */
export function OkrBlock({ okr, title }: { okr: OkrObjective[]; title: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Target className="size-4" />{title}</p>
      {okr.length === 0 ? (
        <p className="text-sm text-muted-foreground">평가 기간에 해당하는 목표가 없습니다.</p>
      ) : (
        <ul className="space-y-3">
          {okr.map((o) => (
            <li key={o.id}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{o.title}</span>
                <Badge variant="muted">{o.cycleName}</Badge>
                {!o.owned && <Badge variant="outline">KR 담당</Badge>}
              </div>
              <Bar value={o.progress} />
              {o.keyResults.length > 0 && (
                <ul className="mt-1.5 space-y-1 pl-3">
                  {o.keyResults.map((k) => (
                    <li key={k.id} className="grid grid-cols-[1fr_8rem] items-center gap-2 text-xs text-muted-foreground">
                      <span className={cn('truncate', k.mine && 'text-foreground')}>{k.title}</span>
                      <Bar value={k.progress} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AnswerValueView({ q, v, labels }: { q: TemplateQuestion; v: Answers[string] | undefined; labels: string[] }) {
  if (v === undefined) return <p className="text-sm text-muted-foreground">답변 없음</p>;
  if (q.type === 'RATING') return <RatingPill value={v as number} labels={q.scaleLabels ?? labels} />;
  if (q.type === 'TEXT') return <p className="whitespace-pre-wrap text-sm">{v as string}</p>;
  if (q.type === 'COMPETENCY') {
    const m = v as Record<string, number>;
    return (
      <ul className="grid gap-1 sm:grid-cols-2">
        {(q.competencies ?? []).map((c) => (
          <li key={c} className="flex items-center justify-between gap-2 text-sm"><span>{c}</span><RatingPill value={m[c]} labels={labels} /></li>
        ))}
      </ul>
    );
  }
  return null;
}

/** 제출된(또는 작성 중) 평가서 읽기 전용 */
export function AnswersView({ template, kind, answers, okr }: { template: TemplateSnapshot; kind: ReviewKind; answers: Answers; okr?: OkrObjective[] }) {
  return (
    <div className="space-y-4">
      {sectionsFor(template, kind).map((s) => (
        <section key={s.id} className="space-y-3">
          <h4 className="text-sm font-semibold">{s.title}</h4>
          {s.questions.map((q) => (
            q.type === 'OKR'
              ? (okr ? <OkrBlock key={q.id} okr={okr} title={q.title} /> : null)
              : (
                <div key={q.id} className="space-y-1">
                  <p className="text-[13px] text-muted-foreground">{q.title}</p>
                  <AnswerValueView q={q} v={answers[q.id]} labels={template.ratingLabels} />
                </div>
              )
          ))}
        </section>
      ))}
    </div>
  );
}
