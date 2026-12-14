'use client';
import { useParams } from 'next/navigation';
import { ParticipantPage } from '@/features/reviews/participant-view';

export default function ReviewParticipantPage() {
  const { id } = useParams<{ id: string }>();
  return <ParticipantPage id={id} />;
}
