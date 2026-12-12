'use client';
import { useParams } from 'next/navigation';
import { ClientDetailView } from '@/features/crm/client-detail';
import { CrmGate } from '@/features/crm/ui';

export default function CrmClientDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <CrmGate><ClientDetailView id={id} /></CrmGate>;
}
