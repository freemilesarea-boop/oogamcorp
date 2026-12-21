'use client';
import { createContext, useContext } from 'react';
import type { SitemapData } from './types';

/**
 * 직접 만든 화면(HTML) 안 링크 중, 없는(삭제·미게시) 상세 페이지로 가는 링크는 누를 수 없게 한다.
 * 상세 페이지 주소(/news·/careers·/business·/brands·/portfolio/슬러그)만 대상으로 하고,
 * 게시된 항목 목록(사이트맵 데이터)에 없으면 링크를 끈다. 목록을 모르면(미리보기·조회 실패) 손대지 않는다.
 */
const DETAIL_RE = /^\/(news|careers|business|brands|portfolio)\/[^/]+$/;

export function livePaths(data: SitemapData | null): string[] | undefined {
  if (!data) return undefined;
  const out = new Set<string>();
  for (const a of data.businessAreas ?? []) out.add(`/business/${a.slug}`);
  for (const b of data.brands ?? []) out.add(`/brands/${b.slug}`);
  for (const p of data.portfolio ?? []) out.add(`/portfolio/${p.slug}`);
  for (const p of data.posts ?? []) out.add(`/${p.type === 'CAREER' ? 'careers' : 'news'}/${p.slug}`);
  return [...out].sort();
}

/** 프레임 안에서 실행: 없는 상세 페이지 링크를 끈다 (href 제거 → 클릭·이동 안 됨) */
export function deadLinkScript(paths: string[]): string {
  const list = JSON.stringify(paths).replace(/</g, '\\u003c');
  return `<script>(function(){var L={};${list}.forEach(function(p){L[p]=1});var R=${DETAIL_RE.toString()};document.querySelectorAll('a[href]').forEach(function(a){var u;try{u=new URL(a.getAttribute('href'),location.href)}catch(e){return}if(!/^https?:$/.test(u.protocol))return;if(u.host!==location.host&&!/(^|\\.)oogam\\.co\\.kr$/i.test(u.hostname))return;var p=u.pathname.replace(/\\/+$/,'');try{p=decodeURIComponent(p)}catch(e){}if(!R.test(p)||L[p])return;a.removeAttribute('href');a.setAttribute('aria-disabled','true');a.setAttribute('data-oogam-dead','');a.style.cursor='default';});})();</script>`;
}

const LiveLinksContext = createContext<string[] | undefined>(undefined);

export function LiveLinksProvider({ paths, children }: { paths?: string[]; children: React.ReactNode }) {
  return <LiveLinksContext.Provider value={paths}>{children}</LiveLinksContext.Provider>;
}

export const useLivePaths = () => useContext(LiveLinksContext);
