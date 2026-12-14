'use client';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { apiGet } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import './rendered.css';

interface PrintData {
  id: string;
  title: string;
  icon: string | null;
  coverUrl: string | null;
  html: string;
  smallText: boolean;
  updatedAt: string;
  updatedBy: { id: string; name: string } | null;
}

/**
 * 문서 인쇄 · PDF 저장 화면 (/admin/docs/:id/print). 서버가 저장된 본문으로 만든 HTML 을 그대로 보여 주고
 * 브라우저 인쇄(대상: PDF로 저장)를 쓴다. 서버리스에 Chromium 을 두지 않기 위한 방식. 열람 권한·감사 로그는 API 가 처리.
 */
export function DocPrint({ id, autoPrint }: { id: string; autoPrint: boolean }) {
  const q = useQuery({ queryKey: ['docs', 'print', id], queryFn: () => apiGet<PrintData>(`/documents/${id}/export/print`), staleTime: Infinity });
  useEffect(() => {
    if (q.data) document.title = q.data.title;
    if (!q.data || !autoPrint) return;
    // 이미지가 로드된 뒤 인쇄 대화상자
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.rendered-doc img'));
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      window.print();
    };
    const t = setTimeout(go, 1500);
    Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : new Promise((r) => { i.onload = i.onerror = r; })))).then(() => setTimeout(go, 100));
    return () => clearTimeout(t);
  }, [q.data, autoPrint]);
  if (q.isLoading) return <LoadingRows rows={8} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} />;
  const d = q.data;
  return (
    <article>
      {d.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={d.coverUrl} alt="" className="mb-6 h-40 w-full rounded-md object-cover print:h-32" />
      )}
      <h1 className="mb-1 text-3xl font-bold leading-tight">{d.icon ? `${d.icon} ` : ''}{d.title}</h1>
      <p className="mb-6 text-xs text-gray-500">마지막 수정 {formatDateTime(d.updatedAt)}{d.updatedBy ? ` · ${d.updatedBy.name}` : ''}</p>
      <div className={d.smallText ? 'rendered-doc rendered-small' : 'rendered-doc'} dangerouslySetInnerHTML={{ __html: d.html }} />
    </article>
  );
}
