'use client';
import { use } from 'react';
import { CertificatePrint } from '@/features/hr/certificates';

export default function CertificatePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <CertificatePrint id={id} />;
}
