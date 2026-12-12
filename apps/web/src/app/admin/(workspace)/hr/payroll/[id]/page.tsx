'use client';
import { use } from 'react';
import { PayrollRunView } from '@/features/hr/payroll-admin';

export default function PayrollRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PayrollRunView id={id} />;
}
