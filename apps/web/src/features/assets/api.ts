'use client';
import { useQuery } from '@tanstack/react-query';
import { apiGet, type Paginated } from '@/lib/api';
import type { Asset, AssetCategory, AssetDetail, AssetStats, Depreciation, MyAssetItem, OpenAssignment } from './types';

type Q = Record<string, string | number | undefined>;

export const assetKeys = {
  all: ['assets'] as const,
  list: (q: Q) => ['assets', 'list', q] as const,
  detail: (id: string) => ['assets', 'detail', id] as const,
  categories: ['assets', 'categories'] as const,
  stats: ['assets', 'stats'] as const,
  depreciation: ['assets', 'depreciation'] as const,
  open: (userId: string) => ['assets', 'open', userId] as const,
  mine: ['assets', 'mine'] as const,
};

export const useAssets = (q: Q) => useQuery({ queryKey: assetKeys.list(q), queryFn: () => apiGet<Paginated<Asset>>('/assets', q), retry: false });
export const useAsset = (id: string) => useQuery({ queryKey: assetKeys.detail(id), queryFn: () => apiGet<AssetDetail>(`/assets/${id}`), retry: false });
export const useAssetCategories = (enabled = true) =>
  useQuery({ queryKey: assetKeys.categories, queryFn: () => apiGet<AssetCategory[]>('/assets/categories'), staleTime: 30_000, retry: false, enabled });
export const useAssetStats = () => useQuery({ queryKey: assetKeys.stats, queryFn: () => apiGet<AssetStats>('/assets/stats'), retry: false });
export const useDepreciation = (enabled: boolean) =>
  useQuery({ queryKey: assetKeys.depreciation, queryFn: () => apiGet<Depreciation>('/assets/depreciation'), retry: false, enabled });
export const useOpenAssignments = (userId: string, enabled = true) =>
  useQuery({ queryKey: assetKeys.open(userId), queryFn: () => apiGet<OpenAssignment[]>('/assets/assignments/open', { userId }), retry: false, enabled: enabled && !!userId });
export const useMyAssets = () => useQuery({ queryKey: assetKeys.mine, queryFn: () => apiGet<{ current: MyAssetItem[]; history: MyAssetItem[] }>('/assets/me'), retry: false });
