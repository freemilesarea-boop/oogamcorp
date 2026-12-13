'use client';
import { useParams } from 'next/navigation';
import { ObjectiveDetailView } from '@/features/goals/objective-detail';

export default function ObjectivePage() {
  const { id } = useParams<{ id: string }>();
  return <ObjectiveDetailView id={id} />;
}
