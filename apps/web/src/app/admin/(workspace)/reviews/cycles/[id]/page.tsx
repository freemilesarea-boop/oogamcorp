'use client';
import { useParams } from 'next/navigation';
import { CycleDetailView } from '@/features/reviews/cycle-admin';

export default function ReviewCyclePage() {
  const { id } = useParams<{ id: string }>();
  return <CycleDetailView id={id} />;
}
