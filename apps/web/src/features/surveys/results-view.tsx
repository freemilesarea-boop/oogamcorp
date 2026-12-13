'use client';
import { Lock } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { choiceChartData, formatRate, rankingRows, scaleChartData } from './survey-utils';
import type { QuestionResult, SurveyQuestion, SurveyResults } from './types';

const FG = 'var(--fg)';

function CountTooltip({ active, payload, label }: { active?: boolean; payload?: { payload: { count: number; percent: number } }[]; label?: string | number }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2 text-xs shadow-lg tabular-nums">
      <p className="mb-0.5 font-medium">{label}</p>
      <p>{p.count}명 · {p.percent}%</p>
    </div>
  );
}

/** 잠긴 결과 (익명 3명 미만) */
export function LockedResults({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center" data-testid="survey-results-locked">
      <Lock className="size-5 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium">{message}</p>
      <p className="text-xs text-muted-foreground">익명 설문은 응답자를 짐작할 수 없도록 응답이 적을 때 결과를 보여주지 않습니다.</p>
    </div>
  );
}

export function ResultsSummary({ r }: { r: SurveyResults }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Stat label="응답" value={`${r.responseCount}명`} />
      <Stat label="대상" value={r.audienceCount === null ? '-' : `${r.audienceCount}명`} />
      <Stat label="응답률" value={formatRate(r.responseRate)} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export function ResultsView({ questions, results, compact = false }: { questions: SurveyQuestion[]; results: SurveyResults; compact?: boolean }) {
  if (results.locked) return <LockedResults message={results.lockedMessage ?? '응답이 3명 이상일 때 공개됩니다'} />;
  const byId = new Map(questions.map((q) => [q.id, q]));
  return (
    <div className="space-y-4">
      {results.questions.map((r, i) => {
        const q = byId.get(r.questionId);
        if (!q) return null;
        if (compact) return <QuestionChart key={r.questionId} r={r} compact />;
        return (
          <Card key={r.questionId}>
            <CardHeader>
              <CardTitle className="text-[15px]"><span className="mr-1 text-muted-foreground tabular-nums">{i + 1}.</span>{q.title}</CardTitle>
              <p className="text-xs text-muted-foreground">응답 {r.answered}명</p>
            </CardHeader>
            <CardContent><QuestionChart r={r} /></CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function QuestionChart({ r, compact = false }: { r: QuestionResult; compact?: boolean }) {
  switch (r.type) {
    case 'SINGLE_CHOICE':
    case 'MULTI_CHOICE': {
      const data = choiceChartData(r);
      if (compact) {
        return (
          <ul className="space-y-1.5">
            {data.map((d) => (
              <li key={d.label} className="text-sm">
                <div className="flex justify-between"><span>{d.label}</span><span className="tabular-nums text-muted-foreground">{d.count}명 · {d.percent}%</span></div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-foreground" style={{ width: `${d.percent}%` }} /></div>
              </li>
            ))}
          </ul>
        );
      }
      return (
        <>
          <div style={{ height: Math.max(120, data.length * 40) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 0, right: 40, left: 0, bottom: 0 }}>
                <CartesianGrid horizontal={false} stroke="var(--border)" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="label" width={120} tick={{ fontSize: 12 }} />
                <Tooltip content={<CountTooltip />} cursor={{ fill: 'var(--muted)' }} />
                <Bar dataKey="count" fill={FG} radius={[0, 4, 4, 0]} maxBarSize={22} label={{ position: 'right', fontSize: 11, formatter: (v: unknown) => `${v}` }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {r.otherTexts.length > 0 && <TextList title="기타 입력" texts={r.otherTexts} />}
        </>
      );
    }
    case 'SCALE': {
      const data = scaleChartData(r);
      return (
        <>
          <p className="mb-2 text-sm">평균 <span className="font-semibold tabular-nums">{r.average ?? '-'}</span> <span className="text-muted-foreground">/ {r.max}</span></p>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip content={<CountTooltip />} cursor={{ fill: 'var(--muted)' }} />
                <Bar dataKey="count" fill={FG} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      );
    }
    case 'DATE':
      return r.dates.length ? (
        <Table>
          <THead><TR><TH>날짜</TH><TH className="text-right">응답</TH></TR></THead>
          <TBody>{r.dates.map((d) => <TR key={d.date}><TD className="tabular-nums">{d.date}</TD><TD className="text-right tabular-nums">{d.count}명</TD></TR>)}</TBody>
        </Table>
      ) : <p className="text-sm text-muted-foreground">응답 없음</p>;
    case 'RANKING':
      return (
        <Table>
          <THead><TR><TH>순위</TH><TH>보기</TH><TH className="text-right">평균 순위</TH><TH className="text-right">1위 선택</TH><TH className="text-right">점수</TH></TR></THead>
          <TBody>
            {rankingRows(r).map((o) => (
              <TR key={o.optionId}><TD className="tabular-nums">{o.place}</TD><TD>{o.label}</TD><TD className="text-right tabular-nums">{o.averageRank ?? '-'}</TD><TD className="text-right tabular-nums">{o.firstCount}</TD><TD className="text-right tabular-nums">{o.score}</TD></TR>
            ))}
          </TBody>
        </Table>
      );
    case 'TEXT':
    case 'LONG_TEXT':
      return r.texts.length ? <TextList texts={r.texts} /> : <p className="text-sm text-muted-foreground">응답 없음</p>;
  }
}

function TextList({ texts, title }: { texts: string[]; title?: string }) {
  return (
    <div className="mt-2">
      {title && <p className="mb-1 text-xs font-medium text-muted-foreground">{title}</p>}
      <ul className="max-h-72 space-y-1.5 overflow-y-auto">
        {texts.map((t, i) => <li key={i} className="rounded-md bg-muted/50 px-3 py-2 text-sm whitespace-pre-line">{t}</li>)}
      </ul>
    </div>
  );
}
