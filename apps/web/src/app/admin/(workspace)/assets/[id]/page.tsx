'use client';
import { useParams } from 'next/navigation';
import { AssetDetailView } from '@/features/assets/asset-detail';
import { AssetsGate } from '@/features/assets/ui';

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <AssetsGate><AssetDetailView id={id} /></AssetsGate>;
}
