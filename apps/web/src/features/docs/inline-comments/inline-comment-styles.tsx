'use client';
import { useQuery } from '@tanstack/react-query';
import { apiGet, type Paginated } from '@/lib/api';
import type { CommentItem } from '../api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 문서 댓글 목록 (댓글 패널과 같은 캐시 키·조건) */
export function usePageComments(pageId: string) {
  return useQuery({
    queryKey: ['comments', 'PAGE', pageId],
    queryFn: () => apiGet<Paginated<CommentItem>>('/comments', { targetType: 'PAGE', targetId: pageId, pageSize: 100, order: 'asc' }),
  });
}

/**
 * 열린(해결 안 된) 선택 영역 댓글만 본문에서 강조한다. 해결·삭제된 스레드의 표시는 남아 있어도 색이 없다.
 * 강조는 data-comment-id 속성 선택자로 칠한다 (마크 자체는 Yjs 문서에 있어 공동 편집 중에도 글자를 따라간다).
 */
export function InlineCommentStyles({ pageId }: { pageId: string }) {
  const q = usePageComments(pageId);
  const ids = (q.data?.items ?? []).filter((c) => c.anchor && !c.resolvedAt && !c.deleted && UUID.test(c.anchor.id)).map((c) => c.anchor!.id);
  if (!ids.length) return null;
  const sel = ids.map((id) => `.doc-prose [data-comment-id="${id}"]`).join(',\n');
  return (
    <style>{`${sel}{background-color:rgb(250 204 21 / 0.3);border-bottom:2px solid rgb(245 158 11);cursor:pointer;border-radius:2px}
@media print{${sel}{background:none;border:0}}`}</style>
  );
}
