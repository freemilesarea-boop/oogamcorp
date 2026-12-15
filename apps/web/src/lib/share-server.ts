import 'server-only';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import { loadBackend } from './cms-backend';
import { isCmsSite, isStaticSite, isWorkspace } from './site-mode';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** API(share-public.controller.ts)의 열람 증명 쿠키 이름과 같아야 한다 */
export const SHARE_ACCESS_COOKIE = 'oogam_share_access';

export interface SharedPage {
  title: string;
  icon: string | null;
  coverUrl: string | null;
  html: string;
  description: string;
  fullWidth: boolean;
  smallText: boolean;
  updatedAt: string;
  isRoot: boolean;
  root: { title: string; icon: string | null; href: string };
  breadcrumbs: { title: string; icon: string | null; href: string }[];
  children: { id: string; title: string; icon: string | null; href: string }[];
}

export type ShareResult = { kind: 'ok'; page: SharedPage } | { kind: 'password' } | { kind: 'notfound' } | { kind: 'error' };

/**
 * 공개 웹 공유 페이지 조회 (서버 컴포넌트 전용). 브라우저 쿠키 중 열람 증명만 X-Share-Access 로 넘기고,
 * 요청 제한이 방문자 IP 기준이 되도록 X-Forwarded-For 를 전달한다. 세션 쿠키는 보내지 않는다(공개 보기는 항상 익명).
 */
export const fetchSharedPage = cache(async (token: string, pageId?: string): Promise<ShareResult> => {
  if (isStaticSite || (isCmsSite && !isWorkspace)) return { kind: 'notfound' };
  if (!TOKEN_RE.test(token) || (pageId !== undefined && !UUID_RE.test(pageId))) return { kind: 'notfound' };
  const h = await headers();
  const access = (await cookies()).get(SHARE_ACCESS_COOKIE)?.value;
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || '';
  try {
    const base = isCmsSite ? `http://127.0.0.1:${await (await loadBackend()).internalPort()}` : API;
    const path = `/api/v1/share/${encodeURIComponent(token)}${pageId ? `/pages/${pageId}` : ''}`;
    const res = await fetch(`${base}${path}`, {
      cache: 'no-store',
      headers: { ...(access ? { 'x-share-access': access } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}), accept: 'application/json' },
    });
    if (res.status === 401) return { kind: 'password' };
    if (res.status === 404 || res.status === 400) return { kind: 'notfound' };
    if (!res.ok) return { kind: 'error' };
    return { kind: 'ok', page: (await res.json()) as SharedPage };
  } catch {
    return { kind: 'error' };
  }
});
