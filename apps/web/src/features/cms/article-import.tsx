'use client';
import { Link2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { apiPost } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCmsMutation } from './shared';

/** 서버가 기사 주소에서 읽어 온 초안 (POST /cms/article-import) */
export interface ArticleDraft {
  title: string | null;
  excerpt: string | null;
  coverImageUrl: string | null;
  source: string | null;
  sourceUrl: string;
  publishedAt: string | null;
}

interface DraftTarget {
  title: string; excerpt: string; body: string; coverImageUrl: string; publishedAt: string; source: string; sourceUrl: string;
}

/** ISO → datetime-local (브라우저 시간대) */
const toLocal = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** 읽어 온 값으로 폼 채우기. 찾은 값만 덮어쓰고, 본문은 비어 있을 때만 요약 + 원문 링크로 채운다 */
export function applyArticleDraft<T extends DraftTarget>(f: T, d: ArticleDraft): T {
  const next = { ...f };
  if (d.title) next.title = d.title;
  if (d.excerpt) next.excerpt = d.excerpt;
  if (d.coverImageUrl) next.coverImageUrl = d.coverImageUrl;
  if (d.publishedAt) next.publishedAt = toLocal(d.publishedAt);
  if (d.source) next.source = d.source;
  next.sourceUrl = d.sourceUrl;
  if (!f.body.trim()) {
    const link = `[기사 원문 보기${d.source ? ` — ${d.source}` : ''}](${d.sourceUrl.replace(/\)/g, '%29')})`;
    next.body = d.excerpt ? `> ${d.excerpt}\n\n${link}\n` : `${link}\n`;
  }
  return next;
}

/** 뉴스·인사이트 편집 화면 맨 위: 기사 주소를 붙여 넣으면 제목·요약·언론사·날짜·대표 이미지를 채운다 */
export function ArticleImportBox({ disabled, onDraft }: { disabled?: boolean; onDraft: (d: ArticleDraft) => void }) {
  const [url, setUrl] = useState('');
  const run = useCmsMutation((u: string) => apiPost<ArticleDraft>('/cms/article-import', { url: u }), '기사 내용을 채웠습니다. 저장 전에 확인해 주세요.');
  const submit = () => {
    const u = url.trim();
    if (!u || run.isPending) return;
    run.mutate(u, { onSuccess: (d) => onDraft(d as ArticleDraft) });
  };
  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3">
      <label htmlFor="po-import" className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium"><Link2 className="h-4 w-4" aria-hidden />기사 주소로 채우기</label>
      <div className="flex gap-2">
        <Input
          id="po-import" type="url" inputMode="url" placeholder="https://… 기사 주소를 붙여 넣으세요" maxLength={2048} value={url} disabled={disabled}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            // 폼 저장으로 넘어가지 않게
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button type="button" variant="outline" disabled={disabled || !url.trim() || run.isPending} onClick={submit}>
          {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-label="불러오는 중" /> : '채우기'}
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">제목·요약·언론사·게시일·대표 이미지를 채웁니다. 기사 전문은 가져오지 않아요. 언론사 사진은 저작권이 있으니 확인 후 사용하세요.</p>
    </div>
  );
}
