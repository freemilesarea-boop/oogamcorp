'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import { docKeys, type ReactionSummary, type UserLite } from './api';

/** 13단계: 공개 웹 링크 · 페이지 옵션 · 페이지 정보 · 반응 · 내보내기 */

export interface PublicLinkInfo {
  canManage: boolean;
  canPublish: boolean;
  link: {
    id: string;
    token: string | null;
    url: string | null;
    includeSubpages: boolean;
    expiresAt: string | null;
    hasPassword: boolean;
    active: boolean;
    expired: boolean;
    viewCount: number;
    lastViewedAt: string | null;
    createdAt: string;
  } | null;
}

export interface PageInfo {
  views: number;
  viewers: number;
  recentViewers: { user: UserLite; visitedAt: string; views: number }[];
  createdAt: string;
  createdBy: UserLite | null;
  updatedAt: string;
  updatedBy: UserLite | null;
  lockedAt: string | null;
  lockedBy: UserLite | null;
  version: number;
  characters: number;
  words: number;
  comments: number;
  children: number;
}

export interface PageOptions { fullWidth?: boolean; smallText?: boolean; locked?: boolean }

export const shareKeys = {
  link: (id: string) => ['docs', 'public-link', id] as const,
  info: (id: string) => ['docs', 'info', id] as const,
  reactions: (id: string) => ['docs', 'reactions', id] as const,
};

export function usePublicLink(pageId: string, enabled = true) {
  return useQuery({ queryKey: shareKeys.link(pageId), queryFn: () => apiGet<PublicLinkInfo>(`/documents/${pageId}/public-link`), enabled });
}

export function usePublicLinkActions(pageId: string) {
  const qc = useQueryClient();
  const set = (d: PublicLinkInfo) => qc.setQueryData(shareKeys.link(pageId), d);
  return {
    upsert: useMutation({
      mutationFn: (body: { includeSubpages?: boolean; expiresAt?: string | null; password?: string | null }) => apiPut<PublicLinkInfo>(`/documents/${pageId}/public-link`, body),
      onSuccess: set,
    }),
    revoke: useMutation({
      mutationFn: () => apiDelete(`/documents/${pageId}/public-link`),
      onSuccess: () => qc.invalidateQueries({ queryKey: shareKeys.link(pageId) }),
    }),
  };
}

export function usePageOptions(pageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PageOptions) => apiPatch(`/documents/${pageId}/options`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: docKeys.doc(pageId) });
      void qc.invalidateQueries({ queryKey: shareKeys.info(pageId) });
    },
  });
}

export function usePageInfo(pageId: string, enabled = true) {
  return useQuery({ queryKey: shareKeys.info(pageId), queryFn: () => apiGet<PageInfo>(`/documents/${pageId}/info`), enabled });
}

export function usePageReactions(pageId: string) {
  return useQuery({ queryKey: shareKeys.reactions(pageId), queryFn: () => apiGet<ReactionSummary[]>(`/documents/${pageId}/reactions`) });
}

export function useTogglePageReaction(pageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (emoji: string) => apiPost<{ on: boolean; reactions: ReactionSummary[] }>(`/documents/${pageId}/reactions`, { emoji }),
    onSuccess: (r) => qc.setQueryData(shareKeys.reactions(pageId), r.reactions),
  });
}

export function toggleCommentReaction(commentId: string, emoji: string) {
  return apiPost<{ on: boolean; reactions: ReactionSummary[] }>(`/comments/${commentId}/reactions`, { emoji });
}

/** 빠른 반응 이모지 */
export const QUICK_EMOJIS = ['👍', '❤️', '🎉', '😄', '👀', '🙏', '✅', '🔥'];

export function exportUrl(pageId: string, format: 'md' | 'html' | 'zip', subpages = false) {
  return `/api/v1/documents/${pageId}/export?format=${format}${subpages ? '&subpages=1' : ''}`;
}

/** 공개 주소 전체 URL */
export function absoluteUrl(path: string) {
  return typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
}
