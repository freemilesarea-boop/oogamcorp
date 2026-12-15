import type { Metadata } from 'next';
import { SharedPageView } from '@/features/share/shared-page-view';
import { fetchSharedPage } from '@/lib/share-server';

export const dynamic = 'force-dynamic';

/** 공개 페이지는 항상 검색엔진 색인 금지 (미들웨어의 X-Robots-Tag 와 이중 적용) */
const robots: Metadata['robots'] = { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } };

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const r = await fetchSharedPage(token);
  return { title: { absolute: r.kind === 'ok' ? r.page.title : '공유된 페이지' }, description: r.kind === 'ok' ? r.page.description : undefined, robots, referrer: 'no-referrer' };
}

/** 13단계: 공개 웹 공유 페이지 (로그인 없이 읽기 전용) */
export default async function SharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedPageView result={await fetchSharedPage(token)} token={token} />;
}
