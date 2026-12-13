'use client';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { ErrorState } from '@/components/admin/states';
import { Spinner } from '@/components/ui/misc';
import { apiGet } from '@/lib/api';
import type { AssetLabel } from './types';

/** 자산 라벨 인쇄 (A4 한 장에 3열). QR 은 자산 상세 주소 — 서버에서 SVG 로 만든다(외부 서비스 없음) */
export function AssetLabelsPrint() {
  const params = useSearchParams();
  const ids = params.get('ids') ?? '';
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const q = useQuery({
    queryKey: ['assets', 'labels', ids, origin],
    queryFn: () => apiGet<AssetLabel[]>('/assets/labels', { ids, origin }),
    enabled: !!ids,
    retry: false,
  });
  if (!ids) return <p className="p-6 text-sm text-muted-foreground">자산 목록에서 라벨을 인쇄할 자산을 선택하세요.</p>;
  if (q.error) return <div className="p-6"><ErrorState error={q.error} /></div>;
  if (q.isLoading || !q.data) return <div className="flex justify-center p-10"><Spinner /></div>;
  return (
    <div className="grid grid-cols-3 gap-[4mm]" aria-label="자산 라벨">
      {q.data.map((l) => (
        <div key={l.id} className="flex break-inside-avoid items-center gap-2 rounded border border-gray-300 p-[3mm] text-black" data-testid="asset-label">
          {/* eslint-disable-next-line @next/next/no-img-element -- 서버가 만든 QR SVG 를 data URL 로 표시 (HTML 주입 없음) */}
          <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(l.svg)}`} alt={`${l.tag} QR 코드`} className="size-[22mm] shrink-0" />
          <div className="min-w-0 text-[9pt] leading-tight">
            <p className="font-mono text-[10pt] font-bold">{l.tag}</p>
            <p className="truncate">{l.name}</p>
            <p className="truncate text-gray-600">{l.category}{l.serialNumber ? ` · ${l.serialNumber}` : ''}</p>
            <p className="mt-1 text-[7pt] text-gray-500">오감 회사 자산 — 분실 시 경영지원팀</p>
          </div>
        </div>
      ))}
    </div>
  );
}
