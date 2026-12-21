'use client';
import { createContext, useContext } from 'react';

/** 게시된 상세 페이지 주소 목록을 HTML 블록에 내려 준다 (계산·스크립트는 live-links-core.ts — 서버에서도 호출) */

const LiveLinksContext = createContext<string[] | undefined>(undefined);

export function LiveLinksProvider({ paths, children }: { paths?: string[]; children: React.ReactNode }) {
  return <LiveLinksContext.Provider value={paths}>{children}</LiveLinksContext.Provider>;
}

export const useLivePaths = () => useContext(LiveLinksContext);
