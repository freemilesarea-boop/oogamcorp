'use client';
import { useParams } from 'next/navigation';
import { CalibrationView } from '@/features/reviews/calibration-view';

export default function ReviewCalibrationPage() {
  const { id } = useParams<{ id: string }>();
  return <CalibrationView id={id} />;
}
