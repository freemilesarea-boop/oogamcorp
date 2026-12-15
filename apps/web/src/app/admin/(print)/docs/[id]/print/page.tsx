'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense, use } from 'react';
import { DocPrint } from '@/features/docs/doc-print';

function Inner({ id }: { id: string }) {
  const sp = useSearchParams();
  return <DocPrint id={id} autoPrint={sp.get('auto') !== '0'} />;
}

/** 문서 인쇄 · PDF 저장 (13단계) */
export default function DocPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <Inner id={id} />
    </Suspense>
  );
}
