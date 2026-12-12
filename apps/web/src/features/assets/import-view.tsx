'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { apiPost } from '@/lib/api';
import { assetKeys } from './api';
import { ASSET_STATUS_LABELS, type ImportPreview } from './types';

/** CSV 가져오기: 파일 선택(또는 붙여넣기) → 미리보기·검증 → 전부 유효할 때 일괄 등록 */
export function ImportView() {
  const qc = useQueryClient();
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const check = useMutation({
    mutationFn: () => apiPost<ImportPreview>('/assets/import/preview', { csv }),
    onSuccess: setPreview,
    onError: (e: Error) => { setPreview(null); toast.error(e.message); },
  });
  const commit = useMutation({
    mutationFn: () => apiPost<{ created: number }>('/assets/import/commit', { csv }),
    onSuccess: (r) => { toast.success(`자산 ${r.created}개를 등록했습니다.`); void qc.invalidateQueries({ queryKey: assetKeys.all }); router.push('/admin/assets'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 900_000) { toast.error('파일이 너무 큽니다. 2,000행 이하로 나눠 올리세요.'); return; }
    setCsv(await f.text());
    setPreview(null);
  };
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4 text-sm">
        <p>첫 줄은 한국어 머리글입니다. 필수: <b>자산명</b>, <b>분류</b>(분류 이름 또는 접두어). 선택: 자산번호(비우면 자동), 시리얼번호, 제조사, 모델, 상태(재고·수리 중·지급 중), 사용자 이메일(지급), 위치, 구입일, 구입처, 구입가(구입가 권한자만), 내용연수(개월), 보증 만료일, 라이선스 만료일, 라이선스 수량, 메모.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><a href="/api/v1/assets/import/template" download><Download /> 양식 내려받기</a></Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm hover:bg-muted">
            <Upload className="size-4" /> CSV 파일 선택
            <input type="file" accept=".csv,text/csv" hidden aria-label="CSV 파일 선택" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        <Textarea aria-label="CSV 내용" rows={6} className="font-mono text-xs" placeholder="또는 CSV 내용을 붙여넣으세요" value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} />
        <div className="flex gap-2">
          <Button onClick={() => check.mutate()} disabled={!csv.trim()} loading={check.isPending}>미리보기·검증</Button>
          <Button variant="default" onClick={() => commit.mutate()} disabled={!preview || preview.invalid > 0 || preview.valid === 0} loading={commit.isPending}>
            {preview && preview.invalid === 0 ? `${preview.valid}개 등록` : '등록'}
          </Button>
        </div>
      </Card>
      {preview && (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge variant="outline">전체 {preview.total}</Badge>
            <Badge variant="success">정상 {preview.valid}</Badge>
            {preview.invalid > 0 && <Badge variant="danger">오류 {preview.invalid}</Badge>}
            {preview.headerErrors.map((e) => <Badge key={e} variant="warning">{e}</Badge>)}
          </div>
          {preview.invalid > 0 && <p className="text-sm text-danger">오류가 있는 행을 고친 뒤 다시 검증하세요. 하나라도 오류가 있으면 아무것도 등록하지 않습니다.</p>}
          <Table>
            <THead><TR><TH className="w-12">행</TH><TH>자산명</TH><TH>분류</TH><TH>상태</TH><TH>자산번호</TH><TH>결과</TH></TR></THead>
            <TBody>
              {preview.rows.slice(0, 500).map((r) => (
                <TR key={r.line}>
                  <TD className="tabular-nums text-xs">{r.line}</TD>
                  <TD className="text-sm">{r.values.name ?? '-'}</TD>
                  <TD className="text-sm">{r.category ?? r.values.category ?? '-'}</TD>
                  <TD className="text-xs">{r.status ? ASSET_STATUS_LABELS[r.status] : '-'}</TD>
                  <TD className="font-mono text-xs">{r.values.tag ?? '자동'}</TD>
                  <TD className="text-xs">{r.errors.length ? <span className="text-danger">{r.errors.join(' / ')}</span> : <span className="text-green-700 dark:text-green-400">정상</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </>
      )}
    </div>
  );
}
