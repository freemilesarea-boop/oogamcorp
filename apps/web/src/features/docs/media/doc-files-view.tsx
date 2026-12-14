'use client';
import { useDocument } from '../api';
import { FileLibrary } from './file-library';

function PageScoped({ pageId }: { pageId: string }) {
  const doc = useDocument(pageId);
  return <FileLibrary pageId={pageId} pageTitle={doc.data?.title ?? null} />;
}

/** 문서 홈 "파일" 탭: pageId 가 있으면 그 문서 트리, 없으면 워크스페이스 전체 */
export function DocFilesView({ pageId }: { pageId: string | null }) {
  return pageId ? <PageScoped pageId={pageId} /> : <FileLibrary />;
}
