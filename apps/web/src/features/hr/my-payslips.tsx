'use client';
import { useQuery } from '@tanstack/react-query';
import { Receipt } from 'lucide-react';
import Link from 'next/link';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiGet } from '@/lib/api';
import { hrKeys, type MyPayslipDetail, type MyPayslipItem } from './api';
import { formatMinutes, formatWon } from './format';

export function MyPayslipsView() {
  const q = useQuery({ queryKey: hrKeys.myPayslips, queryFn: () => apiGet<MyPayslipItem[]>('/hr/me/payslips') });
  return (
    <div>
      <PageHeader title="내 급여명세서" description="회사가 발행한 본인 급여명세서만 보입니다. 열면 인쇄·PDF 저장할 수 있습니다." />
      {q.isLoading ? <LoadingRows /> : q.error ? <ErrorState error={q.error} /> : !q.data?.length ? (
        <EmptyState icon={Receipt} title="발행된 급여명세서가 없습니다" description="급여명세서가 발행되면 알림으로 알려 드립니다." />
      ) : (
        <Table>
          <THead><TR><TH>귀속 월</TH><TH>지급일</TH><TH className="text-right">지급 합계</TH><TH className="text-right">공제 합계</TH><TH className="text-right">실지급액</TH><TH /></TR></THead>
          <TBody>
            {q.data.map((p) => (
              <TR key={p.id}>
                <TD><Link href={`/admin/me/payslips/${p.id}`} className="font-medium hover:underline">{p.month} 급여명세서</Link></TD>
                <TD>{p.payDate}</TD>
                <TD className="text-right tabular-nums">{formatWon(p.grossPay)}</TD>
                <TD className="text-right tabular-nums">{formatWon(p.totalDeduction)}</TD>
                <TD className="text-right font-medium tabular-nums">{formatWon(p.netPay)}</TD>
                <TD className="text-right">{!p.viewedAt && <Badge variant="info">새 명세서</Badge>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}

const cell = 'border border-gray-300 px-2.5 py-1.5';

/** A4 인쇄용 급여명세서 (임금명세서 기재 사항: 성명·사번, 지급일, 임금 총액, 항목별 금액, 공제 항목별 금액, 근로일수·근로시간) */
export function PayslipPrint({ id }: { id: string }) {
  const q = useQuery({ queryKey: hrKeys.myPayslip(id), queryFn: () => apiGet<MyPayslipDetail>(`/hr/me/payslips/${id}`) });
  if (q.isLoading) return <LoadingRows rows={10} />;
  if (q.error) return <ErrorState error={q.error} />;
  const p = q.data!;
  const earnings = p.items.filter((i) => i.kind === 'EARNING');
  const deductions = p.items.filter((i) => i.kind === 'DEDUCTION');
  const rows = Math.max(earnings.length, deductions.length, 1);
  return (
    <article>
      <header className="mb-6 border-b-2 border-gray-900 pb-3 text-center">
        <h1 className="text-2xl font-bold tracking-[0.3em]">급여명세서</h1>
        <p className="mt-1 text-sm text-gray-600">{p.month} 귀속 · 지급일 {p.payDate}</p>
      </header>
      <table className="mb-5 w-full border-collapse text-[13px]">
        <tbody>
          <tr><th className={`${cell} w-24 bg-gray-50 text-left`}>성명</th><td className={cell}>{p.name}</td><th className={`${cell} w-24 bg-gray-50 text-left`}>사번</th><td className={cell}>{p.employeeNumber ?? '-'}</td></tr>
          <tr><th className={`${cell} bg-gray-50 text-left`}>부서</th><td className={cell}>{p.department ?? '-'}</td><th className={`${cell} bg-gray-50 text-left`}>직함</th><td className={cell}>{p.title ?? '-'}</td></tr>
          <tr><th className={`${cell} bg-gray-50 text-left`}>근로일수</th><td className={cell}>{p.workDays != null ? `${p.workDays}일` : '-'}</td><th className={`${cell} bg-gray-50 text-left`}>총 근로시간</th><td className={cell}>{formatMinutes(p.workMinutes)}</td></tr>
          <tr><th className={`${cell} bg-gray-50 text-left`}>연장·야간·휴일</th><td className={cell} colSpan={3}>연장 {formatMinutes(p.overtimeMinutes)} · 야간 {formatMinutes(p.nightMinutes)} · 휴일 {formatMinutes(p.holidayMinutes)}</td></tr>
        </tbody>
      </table>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-gray-100"><th className={cell} colSpan={2}>지급 항목</th><th className={cell} colSpan={2}>공제 항목</th></tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i}>
              <td className={cell}>{earnings[i]?.label ?? ''}</td>
              <td className={`${cell} text-right tabular-nums`}>{earnings[i] ? formatWon(earnings[i].amount) : ''}</td>
              <td className={cell}>{deductions[i]?.label ?? ''}</td>
              <td className={`${cell} text-right tabular-nums`}>{deductions[i] ? formatWon(deductions[i].amount) : ''}</td>
            </tr>
          ))}
          <tr className="bg-gray-50 font-semibold">
            <td className={cell}>지급 합계</td><td className={`${cell} text-right tabular-nums`}>{formatWon(p.grossPay)}</td>
            <td className={cell}>공제 합계</td><td className={`${cell} text-right tabular-nums`}>{formatWon(p.totalDeduction)}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-4 flex items-center justify-between border-2 border-gray-900 px-3 py-2 text-base font-bold">
        <span>실지급액</span><span className="tabular-nums">{formatWon(p.netPay)}</span>
      </p>
      {p.memo && <p className="mt-4 whitespace-pre-wrap rounded border border-gray-300 p-3">{p.memo}</p>}
      <footer className="mt-10 space-y-1 text-xs text-gray-600">
        <p>연장·야간·휴일근로수당은 해당 근로시간에 통상임금의 50% 이상을 가산해 계산합니다(근로기준법 제56조). 세부 계산 방법은 회사 급여 규정을 따릅니다.</p>
        <p>이 명세서는 근로기준법 제48조에 따른 임금명세서입니다.</p>
        <p className="pt-4 text-right text-sm font-semibold text-gray-900">{p.company.legalName ?? p.company.name}{p.company.representative ? ` · 대표 ${p.company.representative}` : ''}</p>
        {p.company.address && <p className="text-right">{p.company.address}</p>}
      </footer>
    </article>
  );
}
