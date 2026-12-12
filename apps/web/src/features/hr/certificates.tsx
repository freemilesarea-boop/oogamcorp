'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileBadge, Printer, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiGet, apiPost } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { useDirectory } from '@/lib/directory';
import { formatDate, formatDateTime } from '@/lib/utils';
import { CERT_LABELS, hrKeys, type Certificate } from './api';

const onErr = (e: unknown) => toast.error((e as Error).message);

function CertTable({ rows, showName }: { rows: Certificate[]; showName?: boolean }) {
  return (
    <Table>
      <THead><TR><TH>발급 번호</TH><TH>종류</TH>{showName && <TH>대상</TH>}<TH>용도</TH><TH>발급일시</TH><TH /></TR></THead>
      <TBody>
        {rows.map((c) => (
          <TR key={c.id}>
            <TD className="font-mono text-xs">{c.number}</TD>
            <TD><Badge variant={c.type === 'CAREER' ? 'info' : 'outline'}>{CERT_LABELS[c.type]}</Badge></TD>
            {showName && <TD>{c.snapshot.name}</TD>}
            <TD>{c.purpose}</TD>
            <TD className="text-muted-foreground">{formatDateTime(c.issuedAt)}</TD>
            <TD className="text-right"><Button size="sm" variant="outline" asChild><Link href={`/admin/me/certificates/${c.id}`}><Printer /> 보기·인쇄</Link></Button></TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

export function MyCertificatesView() {
  const can = useCan();
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: hrKeys.myCertificates, queryFn: () => apiGet<Certificate[]>('/hr/certificates/me') });
  const all = useQuery({ queryKey: ['hr', 'certificates', 'all'], queryFn: () => apiGet<Certificate[]>('/hr/certificates'), enabled: can('employees.manage') });
  const [open, setOpen] = useState(false);
  const [purpose, setPurpose] = useState('');
  const issue = useMutation({
    mutationFn: () => apiPost<Certificate>('/hr/certificates/me', { type: 'EMPLOYMENT', purpose }),
    onSuccess: (c) => {
      toast.success(`재직증명서를 발급했습니다. (${c.number})`);
      setOpen(false);
      setPurpose('');
      void qc.invalidateQueries({ queryKey: ['hr'] });
      window.open(`/admin/me/certificates/${c.id}`, '_blank', 'noopener');
    },
    onError: onErr,
  });
  const mineView = mine.isLoading ? <LoadingRows /> : mine.error ? <ErrorState error={mine.error} /> : !mine.data?.length ? (
    <EmptyState icon={FileBadge} title="발급한 증명서가 없습니다" description="재직증명서는 바로 발급해 인쇄하거나 PDF 로 저장할 수 있습니다." action={<Button onClick={() => setOpen(true)}><Plus /> 재직증명서 발급</Button>} />
  ) : <CertTable rows={mine.data} />;
  return (
    <div>
      <PageHeader
        title="증명서 발급"
        description="재직증명서는 본인이 바로 발급할 수 있습니다. 경력증명서(퇴사자)는 인사 담당자가 발급합니다."
        actions={<Button onClick={() => setOpen(true)}><Plus /> 재직증명서 발급</Button>}
      />
      {can('employees.manage') ? (
        <Tabs defaultValue="mine">
          <TabsList><TabsTrigger value="mine">내 증명서</TabsTrigger><TabsTrigger value="all">전체 발급 대장</TabsTrigger></TabsList>
          <TabsContent value="mine">{mineView}</TabsContent>
          <TabsContent value="all">{all.isLoading ? <LoadingRows /> : all.error ? <ErrorState error={all.error} /> : !all.data?.length ? <EmptyState title="발급 기록이 없습니다" /> : <CertTable rows={all.data} showName />}</TabsContent>
        </Tabs>
      ) : mineView}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>재직증명서 발급</DialogTitle>
            <DialogDescription>지금 인사 정보(부서·직함·입사일)로 발급하며, 발급 번호가 매겨져 기록에 남습니다.</DialogDescription>
          </DialogHeader>
          <form id="cert-self" onSubmit={(e) => { e.preventDefault(); issue.mutate(); }}>
            <Field label="용도" htmlFor="cert-purpose" hint="예: 은행 제출용, 비자 신청용 (100자 이내)">
              <Input id="cert-purpose" required maxLength={100} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </Field>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>취소</Button>
            <Button type="submit" form="cert-self" loading={issue.isPending} disabled={!purpose.trim()}>발급</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** 퇴사자 경력증명서 발급 (employees.manage) */
export function CareerCertificateDialog({ userId, name, open, onOpenChange }: { userId: string; name: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [purpose, setPurpose] = useState('');
  const [endDate, setEndDate] = useState('');
  const [duties, setDuties] = useState('');
  const issue = useMutation({
    mutationFn: () => apiPost<Certificate>('/hr/certificates', { userId, type: 'CAREER', purpose, endDate: endDate || undefined, duties: duties || undefined }),
    onSuccess: (c) => {
      toast.success(`경력증명서를 발급했습니다. (${c.number})`);
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ['hr'] });
      window.open(`/admin/me/certificates/${c.id}`, '_blank', 'noopener');
    },
    onError: onErr,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{name} 님 경력증명서 발급</DialogTitle>
          <DialogDescription>퇴사한 직원에게만 발급할 수 있습니다. 퇴사일은 기록이 없으므로 직접 입력하세요.</DialogDescription>
        </DialogHeader>
        <form id="cert-career" className="space-y-3" onSubmit={(e) => { e.preventDefault(); issue.mutate(); }}>
          <Field label="용도" htmlFor="career-purpose"><Input id="career-purpose" required maxLength={100} value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Field>
          <Field label="퇴사일" htmlFor="career-end"><Input id="career-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          <Field label="담당 업무 (선택)" htmlFor="career-duties"><Input id="career-duties" maxLength={200} value={duties} onChange={(e) => setDuties(e.target.value)} /></Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button type="submit" form="cert-career" loading={issue.isPending} disabled={!purpose.trim()}>발급</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function tenure(from: string | null, to: string | null): string | null {
  if (!from || !to) return null;
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  if (months < 0) return null;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y}년` : '', m ? `${m}개월` : '', !y && !m ? '1개월 미만' : ''].filter(Boolean).join(' ');
}

const cell = 'border border-gray-400 px-3 py-2';

/** A4 인쇄용 재직·경력증명서 */
export function CertificatePrint({ id }: { id: string }) {
  const me = useMe();
  const { data: users = [] } = useDirectory();
  const q = useQuery({ queryKey: hrKeys.certificate(id), queryFn: () => apiGet<Certificate>(`/hr/certificates/${id}`) });
  if (q.isLoading) return <LoadingRows rows={10} />;
  if (q.error) return <ErrorState error={q.error} />;
  const c = q.data!;
  const s = c.snapshot;
  const career = c.type === 'CAREER';
  const issuer = c.issuedById === me.user.id ? me.user.name : users.find((u) => u.id === c.issuedById)?.name;
  const period = career ? tenure(s.hireDate, s.endDate) : tenure(s.hireDate, c.issuedAt.slice(0, 10));
  return (
    <article className="flex min-h-[250mm] flex-col">
      <p className="text-xs text-gray-600">발급 번호: <span className="font-mono">{c.number}</span></p>
      <h1 className="my-10 text-center text-3xl font-bold tracking-[0.5em]">{CERT_LABELS[c.type]}</h1>
      <table className="w-full border-collapse text-[14px]">
        <tbody>
          <tr><th className={`${cell} w-32 bg-gray-50 text-left`}>성명</th><td className={cell}>{s.name}</td></tr>
          {s.employeeNumber && <tr><th className={`${cell} bg-gray-50 text-left`}>사번</th><td className={cell}>{s.employeeNumber}</td></tr>}
          <tr><th className={`${cell} bg-gray-50 text-left`}>소속</th><td className={cell}>{s.department ?? '-'}</td></tr>
          <tr><th className={`${cell} bg-gray-50 text-left`}>직위</th><td className={cell}>{s.title ?? '-'}</td></tr>
          <tr><th className={`${cell} bg-gray-50 text-left`}>입사일</th><td className={cell}>{s.hireDate ? formatDate(s.hireDate, { year: 'numeric', month: 'long', day: 'numeric' }) : '-'}</td></tr>
          {career && <tr><th className={`${cell} bg-gray-50 text-left`}>퇴사일</th><td className={cell}>{s.endDate ? formatDate(s.endDate, { year: 'numeric', month: 'long', day: 'numeric' }) : '-'}</td></tr>}
          {period && <tr><th className={`${cell} bg-gray-50 text-left`}>{career ? '재직 기간' : '근속 기간'}</th><td className={cell}>{period}</td></tr>}
          {career && s.duties && <tr><th className={`${cell} bg-gray-50 text-left`}>담당 업무</th><td className={cell}>{s.duties}</td></tr>}
          <tr><th className={`${cell} bg-gray-50 text-left`}>용도</th><td className={cell}>{c.purpose}</td></tr>
        </tbody>
      </table>
      <p className="my-14 text-center text-base">
        {career ? '위 사람은 위와 같이 당사에 재직하였음을 증명합니다.' : '위 사람은 현재 당사에 재직하고 있음을 증명합니다.'}
      </p>
      <p className="text-center text-base">{formatDate(c.issuedAt, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
      <div className="mt-12 space-y-1 text-center">
        <p className="text-lg font-bold">{s.legalName ?? s.organizationName}</p>
        <p className="text-base">대표 {s.representative} <span className="ml-2 text-xs text-gray-500">(직인 생략)</span></p>
        {s.address && <p className="text-xs text-gray-600">{s.address}</p>}
        {(s.businessNumber || s.phone) && <p className="text-xs text-gray-600">{[s.businessNumber && `사업자등록번호 ${s.businessNumber}`, s.phone && `전화 ${s.phone}`].filter(Boolean).join(' · ')}</p>}
      </div>
      <footer className="mt-auto border-t border-gray-300 pt-3 text-[11px] text-gray-500">
        <p>진위 확인: 발급 번호 <span className="font-mono">{c.number}</span>를 알려 주시면 {s.organizationName} 인사 담당{s.phone ? `(${s.phone})` : ''}이 발급 대장과 대조해 확인해 드립니다.</p>
        <p>발급 일시 {formatDateTime(c.issuedAt)}{issuer ? ` · 발급자 ${issuer}` : ''}</p>
      </footer>
    </article>
  );
}
