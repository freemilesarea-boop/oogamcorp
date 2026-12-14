'use client';
import { Check, Download, Eye, FileCode2, FileDown, FileText, Info, Link2, Lock, LockOpen, Maximize2, Printer, Type } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Avatar } from '@/components/ui/misc';
import { useCan } from '@/lib/auth';
import { formatDateTime, timeAgo } from '@/lib/utils';
import { atLeast, type DocumentDetail } from './api';
import { exportUrl, usePageInfo, usePageOptions } from './share-api';

/** 편집 권한(잠금과 무관) — 페이지 옵션·잠금 해제 가능 여부 */
export function useCanEditOptions(doc: DocumentDetail) {
  const can = useCan();
  return atLeast(doc.access, 'EDIT') && can('docs.write');
}

/**
 * 문서 메뉴(…)에 들어가는 13단계 항목: 전체 너비 · 작은 글씨 · 페이지 잠금 · 링크 복사 · 페이지 정보 · 내보내기(MD/HTML/ZIP/PDF).
 */
export function PageOptionsMenuItems({ doc, onInfo }: { doc: DocumentDetail; onInfo: () => void }) {
  const canEdit = useCanEditOptions(doc);
  const options = usePageOptions(doc.id);
  const onError = (e: unknown) => toast.error((e as Error).message);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/admin/docs/${doc.id}`);
      toast.success('페이지 링크를 복사했습니다. (사내 구성원만 열 수 있습니다)');
    } catch {
      toast.error('링크를 복사하지 못했습니다.');
    }
  };
  const check = (on?: boolean) => <Check className={on ? 'opacity-100' : 'opacity-0'} aria-hidden />;
  return (
    <>
      {canEdit && (
        <>
          <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">페이지 옵션</DropdownMenuLabel>
          <DropdownMenuItem role="menuitemcheckbox" aria-checked={!!doc.fullWidth} onSelect={() => options.mutate({ fullWidth: !doc.fullWidth }, { onError })}>
            <Maximize2 /> 전체 너비 <span className="ml-auto">{check(doc.fullWidth)}</span>
          </DropdownMenuItem>
          <DropdownMenuItem role="menuitemcheckbox" aria-checked={!!doc.smallText} onSelect={() => options.mutate({ smallText: !doc.smallText }, { onError })}>
            <Type /> 작은 글씨 <span className="ml-auto">{check(doc.smallText)}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={!!doc.lockedAt}
            onSelect={() => options.mutate({ locked: !doc.lockedAt }, { onSuccess: () => toast.success(doc.lockedAt ? '페이지 잠금을 해제했습니다.' : '페이지를 잠갔습니다. 잠금을 풀 때까지 아무도 편집할 수 없습니다.'), onError })}
          >
            {doc.lockedAt ? <LockOpen /> : <Lock />} {doc.lockedAt ? '페이지 잠금 해제' : '페이지 잠금'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuItem onSelect={() => void copyLink()}><Link2 /> 페이지 링크 복사</DropdownMenuItem>
      <DropdownMenuItem onSelect={onInfo}><Info /> 페이지 정보</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">내보내기</DropdownMenuLabel>
      <DropdownMenuItem asChild><a href={exportUrl(doc.id, 'md')} download><FileText /> Markdown (.md)</a></DropdownMenuItem>
      <DropdownMenuItem asChild><a href={exportUrl(doc.id, 'html')} download><FileCode2 /> HTML (.html)</a></DropdownMenuItem>
      <DropdownMenuItem asChild><a href={exportUrl(doc.id, 'zip', true)} download><Download /> 하위 문서 포함 (.zip)</a></DropdownMenuItem>
      <DropdownMenuItem asChild><a href={`/admin/docs/${doc.id}/print`} target="_blank" rel="noopener"><Printer /> PDF로 저장 (인쇄)</a></DropdownMenuItem>
    </>
  );
}

/** 잠긴 페이지 안내 + (편집 권한자) 잠금 해제 */
export function LockBanner({ doc }: { doc: DocumentDetail }) {
  const canEdit = useCanEditOptions(doc);
  const options = usePageOptions(doc.id);
  if (!doc.lockedAt) return null;
  return (
    <div role="status" data-testid="page-locked" className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/60 px-3 py-2 text-sm">
      <Lock className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">
        잠긴 페이지입니다{doc.lockedBy ? ` · ${doc.lockedBy.name}님이 ${timeAgo(doc.lockedAt)} 잠금` : ''}. 잠금을 해제할 때까지 아무도 편집할 수 없습니다. 댓글은 남길 수 있습니다.
      </span>
      {canEdit && (
        <Button size="sm" variant="outline" loading={options.isPending} onClick={() => options.mutate({ locked: false }, { onError: (e) => toast.error((e as Error).message) })}>
          <LockOpen /> 잠금 해제
        </Button>
      )}
    </div>
  );
}

/** 페이지 정보: 조회 수 · 본 사람 · 최근 본 사람 · 작성/마지막 편집 · 글자 수 */
export function PageInfoPanel({ pageId }: { pageId: string }) {
  const q = usePageInfo(pageId);
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} />;
  const d = q.data;
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="flex justify-between gap-3 py-1.5 text-sm"><dt className="text-muted-foreground">{label}</dt><dd className="text-right">{children}</dd></div>
  );
  return (
    <div className="space-y-5" data-testid="page-info">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground"><Eye className="mr-1 inline size-3.5" />조회 수</p><p className="text-xl font-semibold tabular-nums">{d.views.toLocaleString()}</p></div>
        <div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">본 사람</p><p className="text-xl font-semibold tabular-nums">{d.viewers.toLocaleString()}명</p></div>
      </div>
      <dl className="divide-y divide-border">
        <Row label="작성">{d.createdBy?.name ?? '-'} · {formatDateTime(d.createdAt)}</Row>
        <Row label="마지막 편집">{d.updatedBy?.name ?? '-'} · {timeAgo(d.updatedAt)}</Row>
        {d.lockedAt && <Row label="잠금">{d.lockedBy?.name ?? '-'} · {formatDateTime(d.lockedAt)}</Row>}
        <Row label="글자 수">{d.characters.toLocaleString()}자 · {d.words.toLocaleString()}단어</Row>
        <Row label="댓글 · 하위 문서">{d.comments}개 · {d.children}개</Row>
        <Row label="버전">v{d.version}</Row>
      </dl>
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted-foreground">최근 본 사람</h3>
        {d.recentViewers.length === 0 ? <p className="text-xs text-muted-foreground">아직 기록이 없습니다.</p> : (
          <ul className="space-y-2">
            {d.recentViewers.map((v) => (
              <li key={v.user.id} className="flex items-center gap-2 text-sm">
                <Avatar name={v.user.name} src={v.user.avatarUrl} className="size-6" />
                <span className="flex-1 truncate">{v.user.name}</span>
                <span className="text-xs text-muted-foreground" title={formatDateTime(v.visitedAt)}>{timeAgo(v.visitedAt)} · {v.views}회</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><FileDown className="size-3" /> 내보내기·인쇄는 문서 메뉴(…)에서 할 수 있습니다.</p>
    </div>
  );
}
