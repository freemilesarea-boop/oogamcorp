'use client';
import { useParams } from 'next/navigation';
import { MeetingDetailView } from '@/features/meetings/detail-view';

export default function MeetingDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <MeetingDetailView key={id} id={id} />;
}
