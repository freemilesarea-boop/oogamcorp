'use client';
import { useParams } from 'next/navigation';
import { ContractDetailView } from '@/features/crm/contract-detail';
import { CrmGate } from '@/features/crm/ui';

export default function CrmContractDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <CrmGate><ContractDetailView id={id} /></CrmGate>;
}
