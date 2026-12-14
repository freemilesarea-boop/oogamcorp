'use client';
import { Copy, ExternalLink, Globe, KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDateTime } from '@/lib/utils';
import { absoluteUrl, usePublicLink, usePublicLinkActions } from '../share-api';

/** KST 기준 yyyy-mm-dd 날짜 → 그날 23:59:59 (KST) ISO */
function endOfDayKst(date: string): string {
  return new Date(`${date}T23:59:59+09:00`).toISOString();
}
function toKstDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/**
 * 웹 공개(공유 링크): 외부인이 로그인 없이 읽기 전용으로 볼 수 있는 주소.
 * 만들기는 편집 권한 + '문서 외부 공개' 권한, 공개 중지는 편집 권한이면 누구나. 검색엔진에는 노출하지 않는다.
 */
export function PublicLinkSection({ pageId }: { pageId: string }) {
  const info = usePublicLink(pageId);
  const { upsert, revoke } = usePublicLinkActions(pageId);
  const [password, setPassword] = useState('');
  const [editingPw, setEditingPw] = useState(false);
  const link = info.data?.link;
  const active = !!link?.active;
  const url = link?.url ? absoluteUrl(link.url) : '';
  const onError = (e: unknown) => toast.error((e as Error).message);
  useEffect(() => {
    setEditingPw(false);
    setPassword('');
  }, [link?.id]);

  if (info.isLoading || !info.data) return null;
  const { canManage, canPublish } = info.data;
  if (!canManage && !active) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('공개 링크를 복사했습니다.');
    } catch {
      toast.error('복사하지 못했습니다. 주소를 직접 선택해 복사하세요.');
    }
  };

  return (
    <section aria-labelledby="public-link-title" className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex items-start gap-2.5">
        <Globe className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 id="public-link-title" className="text-sm font-medium">웹에 공개</h3>
          <p className="text-xs text-muted-foreground">
            {active ? '링크가 있는 누구나 로그인 없이 읽을 수 있습니다. 검색엔진에는 노출되지 않습니다.' : '외부 사람과 읽기 전용 링크로 공유합니다. 검색엔진에는 노출되지 않습니다.'}
          </p>
        </div>
        {canManage && (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              role="switch"
              aria-label="웹에 공개"
              className="size-4 accent-current"
              checked={active}
              disabled={upsert.isPending || revoke.isPending || (!active && !canPublish)}
              onChange={(e) => {
                if (e.target.checked) upsert.mutate({ includeSubpages: false }, { onSuccess: () => toast.success('웹에 공개했습니다.'), onError });
                else revoke.mutate(undefined, { onSuccess: () => toast.success('공개를 중지했습니다. 기존 링크는 바로 열리지 않습니다.'), onError });
              }}
            />
          </label>
        )}
      </div>
      {!active && canManage && !canPublish && (
        <p className="rounded-md bg-muted px-2.5 py-2 text-xs text-muted-foreground">문서를 외부에 공개할 권한이 없습니다. 관리자에게 &lsquo;문서 외부 공개&rsquo; 권한을 요청하세요.</p>
      )}
      {link?.expired && canManage && <p className="text-xs text-amber-600">이전 공개 링크가 만료되었습니다. 다시 켜면 새 주소가 만들어집니다.</p>}
      {active && link && (
        <div className="space-y-3">
          {url && (
            <div className="flex gap-1.5">
              <Input readOnly value={url} aria-label="공개 링크" className="h-8 text-xs" onFocus={(e) => e.currentTarget.select()} data-testid="public-link-url" />
              <Button size="sm" variant="outline" onClick={() => void copy()}><Copy /> 복사</Button>
              <Button size="icon-sm" variant="ghost" asChild aria-label="새 탭에서 열기"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink /></a></Button>
            </div>
          )}
          {canManage && canPublish && (
            <div className="grid gap-2.5 text-sm sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="size-4 accent-current" checked={link.includeSubpages} onChange={(e) => upsert.mutate({ includeSubpages: e.target.checked }, { onError })} />
                하위 페이지도 공개
              </label>
              <label className="flex items-center gap-2">
                <span className="shrink-0 text-xs text-muted-foreground">만료일</span>
                <Input
                  type="date"
                  className="h-8 text-xs"
                  aria-label="공개 만료일"
                  min={toKstDate(new Date().toISOString())}
                  value={link.expiresAt ? toKstDate(link.expiresAt) : ''}
                  onChange={(e) => upsert.mutate({ expiresAt: e.target.value ? endOfDayKst(e.target.value) : null }, { onError })}
                />
              </label>
              <div className="sm:col-span-2">
                {editingPw ? (
                  <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (password.length >= 4) upsert.mutate({ password }, { onSuccess: () => { setEditingPw(false); setPassword(''); toast.success('비밀번호를 설정했습니다.'); }, onError }); }}>
                    <Input type="password" autoComplete="new-password" className="h-8 text-xs" placeholder="4자 이상" aria-label="공개 링크 비밀번호" value={password} onChange={(e) => setPassword(e.target.value)} />
                    <Button size="sm" type="submit" disabled={password.length < 4} loading={upsert.isPending}>저장</Button>
                    <Button size="sm" type="button" variant="ghost" onClick={() => setEditingPw(false)}>취소</Button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2 text-xs">
                    <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
                    <span>{link.hasPassword ? '비밀번호로 보호됨' : '비밀번호 없음'}</span>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditingPw(true)}>{link.hasPassword ? '변경' : '설정'}</Button>
                    {link.hasPassword && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => upsert.mutate({ password: null }, { onError })}>해제</Button>}
                  </div>
                )}
              </div>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            조회 {link.viewCount}회{link.lastViewedAt ? ` · 마지막 ${formatDateTime(link.lastViewedAt)}` : ''}{link.expiresAt ? ` · ${formatDateTime(link.expiresAt)}까지` : ''} · 공개 페이지에서는 복제할 수 없고 사내 정보(멘션 대상, 데이터베이스 등)는 표시되지 않습니다.
          </p>
        </div>
      )}
    </section>
  );
}
