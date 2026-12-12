'use client';
import { use } from 'react';
import { PayslipPrint } from '@/features/hr/my-payslips';

export default function PayslipPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PayslipPrint id={id} />;
}
