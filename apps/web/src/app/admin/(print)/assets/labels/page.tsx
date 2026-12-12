'use client';
import { Suspense } from 'react';
import { AssetLabelsPrint } from '@/features/assets/labels-print';

export default function AssetLabelsPage() {
  return <Suspense><AssetLabelsPrint /></Suspense>;
}
