'use client';
import { useParams } from 'next/navigation';
import { PeerReviewPage } from '@/features/reviews/peer-view';

export default function ReviewPeerPage() {
  const { id } = useParams<{ id: string }>();
  return <PeerReviewPage id={id} />;
}
