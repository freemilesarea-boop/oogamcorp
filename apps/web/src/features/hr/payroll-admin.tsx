'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { hrKeys, type DeductionSuggestion, type PayrollRun, type PayrollRunDetail, type PayslipRow } from './api';
import { AMOUNT_RE, codeFor, formatMinutes, formatWon, mergeItems, totalsOf, type PayItem, type PayItemKind } from './format';

const onErr = (e: unknown) => toast.error((e as Error).message);

function defaultMonth(): string {
  const d = new Date(Date.now() + 9 * 3600_000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}
function nextMonth10(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 10));
  return d.toISOString().slice(0, 10);
}

export function StatusBadge({ status }: { status: 'DRAFT' | 'PUBLISHED' }) {
  return status === 'PUBLISHED' ? <Badge variant="success">발행됨</Badge> : <Badge variant="muted">작성 중</Badge>;
}

// ───────────── 목록 ─────────────

export function PayrollRunsView() {
  const router = useRouter();
  const runs = useQuery({ queryKey: hrKeys.runs, queryFn: () => apiGet<PayrollRun[]>('/hr/payroll/runs') });
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(defaultMonth());
  const [payDate, setPayDate] = useState(nextMonth10(defaultMonth()));
  const create = useMutation({
    mutationFn: () => apiPost<PayrollRunDetail>('/hr/payroll/runs', { month, payDate }),
    onSuccess: (r) => {
      toast.success(`${r.month} 급여명세서를 만들었습니다. (${r.payslips.length}명)`);
      router.push(`/admin/hr/payroll/${r.id}`);
    },
    onError: onErr,
  });
  return (
    <div>
      <PageHeader
        title="급여명세서"
        description="임금을 지급할 때 항목별 금액을 적은 명세서를 교부해야 합니다(근로기준법 제48조). 발행하면 직원이 ‘내 급여명세서’에서 확인합니다."
        actions={<Button onClick={() => setOpen(true)}><Plus /> 새 급여명세서</Button>}
      />
      {runs.isLoading ? <LoadingRows /> : runs.error ? <ErrorState error={runs.error} /> : !runs.data?.length ? (
        <EmptyState title="아직 만든 급여명세서가 없습니다" description="귀속 월을 고르면 재직자마다 명세서를 만들고, 근태 기록과 지난달 항목을 미리 채웁니다." action={<Button onClick={() => setOpen(true)}><Plus /> 새 급여명세서</Button>} />
      ) : (
        <Table>
          <THead><TR><TH>귀속 월</TH><TH>지급일</TH><TH>상태</TH><TH className="text-right">인원</TH><TH className="text-right">열람</TH><TH className="text-right">지급 합계</TH><TH className="text-right">실지급 합계</TH></TR></THead>
          <TBody>
            {runs.data.map((r) => (
              <TR key={r.id}>
                <TD><Link href={`/admin/hr/payroll/${r.id}`} className="font-medium hover:underline">{r.month}</Link></TD>
                <TD>{r.payDate}</TD>
                <TD><StatusBadge status={r.status} /></TD>
                <TD className="text-right tabular-nums">{r.payslipCount}</TD>
                <TD className="text-right tabular-nums">{r.status === 'PUBLISHED' ? `${r.viewedCount}/${r.payslipCount}` : '-'}</TD>
                <TD className="text-right tabular-nums">{formatWon(r.grossTotal)}</TD>
                <TD className="text-right tabular-nums">{formatWon(r.netTotal)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>새 급여명세서</DialogTitle>
            <DialogDescription>재직 중인 직원마다 명세서를 만듭니다. 출퇴근 기록이 있으면 근무일·근무시간을, 지난달 명세서가 있으면 항목을 그대로 채웁니다.</DialogDescription>
          </DialogHeader>
          <form id="new-run" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <Field label="귀속 월" htmlFor="run-month"><Input id="run-month" type="month" required value={month} onChange={(e) => { setMonth(e.target.value); if (e.target.value) setPayDate(nextMonth10(e.target.value)); }} /></Field>
            <Field label="지급일" htmlFor="run-paydate"><Input id="run-paydate" type="date" required value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>취소</Button>
            <Button type="submit" form="new-run" loading={create.isPending}>만들기</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ───────────── 상세 ─────────────

export function PayrollRunView({ id }: { id: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const run = useQuery({ queryKey: hrKeys.run(id), queryFn: () => apiGet<PayrollRunDetail>(`/hr/payroll/runs/${id}`) });
  const [editing, setEditing] = useState<PayslipRow | null>(null);
  const [payDate, setPayDate] = useState('');
  useEffect(() => { if (run.data) setPayDate(run.data.payDate); }, [run.data]);
  const refresh = () => { void qc.invalidateQueries({ queryKey: hrKeys.run(id) }); void qc.invalidateQueries({ queryKey: hrKeys.runs }); };
  const publish = useMutation({ mutationFn: () => apiPost(`/hr/payroll/runs/${id}/publish`), onSuccess: () => { toast.success('발행했습니다. 직원에게 알림을 보냈습니다.'); refresh(); }, onError: onErr });
  const unpublish = useMutation({ mutationFn: () => apiPost(`/hr/payroll/runs/${id}/unpublish`), onSuccess: () => { toast.success('발행을 취소했습니다. 직원 화면에서 숨겨집니다.'); refresh(); }, onError: onErr });
  const savePayDate = useMutation({ mutationFn: () => apiPatch(`/hr/payroll/runs/${id}`, { payDate }), onSuccess: () => { toast.success('지급일을 바꿨습니다.'); refresh(); }, onError: onErr });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/hr/payroll/runs/${id}`),
    onSuccess: () => { toast.success('삭제했습니다.'); void qc.invalidateQueries({ queryKey: hrKeys.runs }); router.push('/admin/hr/payroll'); },
    onError: onErr,
  });

  if (run.isLoading) return <LoadingRows rows={8} />;
  if (run.error) return <ErrorState error={run.error} />;
  const r = run.data!;
  const draft = r.status === 'DRAFT';
  const empty = r.payslips.filter((p) => p.items.length === 0).length;
  return (
    <div>
      <PageHeader
        title={`${r.month} 급여명세서`}
        description={draft ? '항목을 채운 뒤 발행하세요. 발행하면 고칠 수 없고(발행 취소 후 수정), 직원에게 알림이 갑니다.' : `발행됨 · ${formatDateTime(r.publishedAt)}`}
        actions={<>
          <StatusBadge status={r.status} />
          <Button variant="outline" asChild><a href={`/api/v1/hr/payroll/runs/${id}/export`} download><Download /> 엑셀</a></Button>
          {draft ? (
            <>
              <Button variant="outline" onClick={() => confirm(`${r.month} 급여명세서를 삭제할까요?`) && remove.mutate()} loading={remove.isPending}><Trash2 /> 삭제</Button>
              <Button onClick={() => (empty === 0 || confirm(`항목이 비어 있는 명세서가 ${empty}건 있습니다. 그대로 발행할까요?`)) && publish.mutate()} loading={publish.isPending}>발행</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => confirm('발행을 취소할까요? 직원 화면에서 숨겨지고 다시 고칠 수 있습니다.') && unpublish.mutate()} loading={unpublish.isPending}>발행 취소</Button>
          )}
        </>}
      />
      <div className="mb-4 flex flex-wrap items-end gap-6 text-sm">
        <div className="flex items-end gap-2">
          <Field label="지급일" htmlFor="paydate"><Input id="paydate" type="date" value={payDate} disabled={!draft} onChange={(e) => setPayDate(e.target.value)} className="w-40" /></Field>
          {draft && payDate !== r.payDate && <Button size="sm" variant="outline" onClick={() => savePayDate.mutate()} loading={savePayDate.isPending}>저장</Button>}
        </div>
        <p>지급 합계 <strong className="tabular-nums">{formatWon(r.totals.grossPay)}</strong></p>
        <p>공제 합계 <strong className="tabular-nums">{formatWon(r.totals.totalDeduction)}</strong></p>
        <p>실지급 합계 <strong className="tabular-nums">{formatWon(r.totals.netPay)}</strong></p>
      </div>
      {r.payslips.length === 0 ? <EmptyState title="명세서가 없습니다" description="귀속 월에 재직 중인 직원이 없습니다." /> : (
        <Table>
          <THead><TR><TH>이름</TH><TH>부서·직함</TH><TH className="text-right">근무일</TH><TH className="text-right">근무시간</TH><TH className="text-right">지급</TH><TH className="text-right">공제</TH><TH className="text-right">실지급액</TH><TH>열람</TH><TH /></TR></THead>
          <TBody>
            {r.payslips.map((p) => (
              <TR key={p.id}>
                <TD className="font-medium">{p.name}</TD>
                <TD className="text-muted-foreground">{[p.department, p.title].filter(Boolean).join(' · ') || '-'}</TD>
                <TD className="text-right tabular-nums">{p.workDays ?? '-'}</TD>
                <TD className="text-right tabular-nums">{formatMinutes(p.workMinutes)}</TD>
                <TD className="text-right tabular-nums">{formatWon(p.grossPay)}</TD>
                <TD className="text-right tabular-nums">{formatWon(p.totalDeduction)}</TD>
                <TD className="text-right font-medium tabular-nums">{formatWon(p.netPay)}</TD>
                <TD className="text-xs text-muted-foreground">{p.viewedAt ? formatDateTime(p.viewedAt) : r.status === 'PUBLISHED' ? '안 읽음' : '-'}</TD>
                <TD className="text-right"><Button size="sm" variant={draft ? 'outline' : 'ghost'} onClick={() => setEditing(p)}>{draft ? '편집' : '보기'}</Button></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <PayslipDialog slip={editing} readOnly={!draft} onClose={() => setEditing(null)} onSaved={refresh} />
    </div>
  );
}

// ───────────── 명세서 편집 ─────────────

interface Row extends PayItem { key: number }
let seq = 0;
const toRows = (items: PayItem[]): Row[] => items.map((i) => ({ ...i, key: ++seq }));

function PayslipDialog({ slip, readOnly, onClose, onSaved }: { slip: PayslipRow | null; readOnly: boolean; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [memo, setMemo] = useState('');
  useEffect(() => {
    if (slip) { setRows(toRows(slip.items)); setMemo(slip.memo ?? ''); }
  }, [slip]);
  const totals = totalsOf(rows);
  const invalid = rows.some((r) => !r.label.trim() || !AMOUNT_RE.test(r.amount));
  const save = useMutation({
    mutationFn: () => apiPut(`/hr/payroll/payslips/${slip!.id}`, {
      items: rows.map((r, i) => ({ kind: r.kind, code: r.code || codeFor(r.label, i, r.kind), label: r.label.trim(), amount: r.amount })),
      memo: memo.trim() || null,
    }),
    onSuccess: () => { toast.success('저장했습니다.'); onSaved(); onClose(); },
    onError: onErr,
  });
  const suggest = useMutation({
    mutationFn: () => {
      const tax = rows.find((r) => r.code === 'INCOME_TAX')?.amount;
      return apiPost<DeductionSuggestion>('/hr/payroll/suggest-deductions', { gross: totals.gross, ...(tax && AMOUNT_RE.test(tax) ? { incomeTax: tax } : {}) });
    },
    onSuccess: (s) => {
      setRows((cur) => toRows(mergeItems(cur, s.items)));
      toast.message('4대보험 제안값을 채웠습니다', { description: s.note });
    },
    onError: onErr,
  });
  const update = (key: number, patch: Partial<PayItem>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = (kind: PayItemKind) => setRows((cur) => [...cur, { key: ++seq, kind, code: '', label: '', amount: '0' }]);
  const section = (kind: PayItemKind, title: string) => (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        {!readOnly && <Button size="sm" variant="ghost" onClick={() => add(kind)} disabled={rows.length >= 30}><Plus /> 항목 추가</Button>}
      </div>
      {rows.filter((r) => r.kind === kind).length === 0 && <p className="text-xs text-muted-foreground">항목이 없습니다.</p>}
      {rows.filter((r) => r.kind === kind).map((r) => (
        <div key={r.key} className="flex items-center gap-2">
          <Input aria-label={`${title} 이름`} placeholder={kind === 'EARNING' ? '예: 기본급' : '예: 국민연금'} value={r.label} disabled={readOnly} onChange={(e) => update(r.key, { label: e.target.value })} className="flex-1" maxLength={40} />
          <Input aria-label={`${r.label || title} 금액`} inputMode="decimal" value={r.amount} disabled={readOnly} onChange={(e) => update(r.key, { amount: e.target.value.replace(/,/g, '').trim() })} className={`w-40 text-right tabular-nums ${AMOUNT_RE.test(r.amount) ? '' : 'border-danger'}`} />
          {!readOnly && <Button size="icon-sm" variant="ghost" aria-label="항목 삭제" onClick={() => setRows((cur) => cur.filter((x) => x.key !== r.key))}><Trash2 /></Button>}
        </div>
      ))}
    </section>
  );
  return (
    <Dialog open={!!slip} onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{slip?.name} 급여명세서</DialogTitle>
          <DialogDescription>
            근무일 {slip?.workDays ?? '-'} · 근무 {formatMinutes(slip?.workMinutes)} · 연장 {formatMinutes(slip?.overtimeMinutes)} · 야간 {formatMinutes(slip?.nightMinutes)} · 휴일 {formatMinutes(slip?.holidayMinutes)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 md:grid-cols-2">
          {section('EARNING', '지급 항목')}
          <div className="space-y-2">
            {section('DEDUCTION', '공제 항목')}
            {!readOnly && (
              <div className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                <Button size="sm" variant="outline" onClick={() => suggest.mutate()} loading={suggest.isPending} disabled={totals.gross === '0.00'}><Sparkles /> 4대보험 제안값 채우기</Button>
                <p className="mt-2">지급 합계 기준 2026년 요율(국민연금 4.5%, 건강보험 3.545%, 장기요양 = 건강보험료×12.95%, 고용보험 0.9%)로 계산한 <strong>제안값</strong>입니다. 소득세는 간이세액표를 확인해 직접 입력한 뒤 다시 누르면 지방소득세(소득세×10%)가 계산됩니다.</p>
              </div>
            )}
          </div>
        </div>
        <Field label="메모 (직원에게 보임)" htmlFor="slip-memo"><Textarea id="slip-memo" rows={2} maxLength={500} value={memo} disabled={readOnly} onChange={(e) => setMemo(e.target.value)} /></Field>
        <div className="grid grid-cols-3 gap-3 rounded-md border border-border p-3 text-sm">
          <p>지급 합계<br /><strong className="tabular-nums">{formatWon(totals.gross)}</strong></p>
          <p>공제 합계<br /><strong className="tabular-nums">{formatWon(totals.deduction)}</strong></p>
          <p>실지급액<br /><strong className={`tabular-nums ${totals.net.startsWith('-') ? 'text-danger' : ''}`}>{formatWon(totals.net)}</strong></p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{readOnly ? '닫기' : '취소'}</Button>
          {!readOnly && <Button onClick={() => save.mutate()} loading={save.isPending} disabled={invalid || totals.net.startsWith('-')}>저장</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
