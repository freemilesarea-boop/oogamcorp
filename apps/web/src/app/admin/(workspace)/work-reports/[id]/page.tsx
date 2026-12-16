'use client';
import { useParams } from 'next/navigation';
import { WorkReportDetailView } from '@/features/work-reports/detail-view';

export default function WorkReportDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <WorkReportDetailView key={id} id={id} />;
}
