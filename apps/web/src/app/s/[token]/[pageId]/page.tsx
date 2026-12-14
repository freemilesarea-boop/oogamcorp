import type { Metadata } from 'next';
import { SharedPageView } from '@/features/share/shared-page-view';
import { fetchSharedPage } from '@/lib/share-server';

export const dynamic = 'force-dynamic';

const robots: Metadata['robots'] = { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } };

export async function generateMetadata({ params }: { params: Promise<{ token: string; pageId: string }> }): Promise<Metadata> {
  const { token, pageId } = await params;
  const r = await fetchSharedPage(token, pageId);
  return { title: { absolute: r.kind === 'ok' ? r.page.title : '공유된 페이지' }, description: r.kind === 'ok' ? r.page.description : undefined, robots, referrer: 'no-referrer' };
}

/** 공개 웹 공유 — 하위 페이지 (링크에서 하위 페이지 공개를 켠 경우) */
export default async function SharedSubPage({ params }: { params: Promise<{ token: string; pageId: string }> }) {
  const { token, pageId } = await params;
  return <SharedPageView result={await fetchSharedPage(token, pageId)} token={token} />;
}
