'use client';
import * as Popover from '@radix-ui/react-popover';
import {
  AlertTriangle, Bell, BellRing, Check, CloudOff, Copy, FilePlus2, History, ImagePlus, LayoutTemplate, Link2, Loader2, Lock, MessageSquare, MoreHorizontal, Paperclip, Share2, SmilePlus, Star, Trash2, Users, Wifi, X,
} from 'lucide-react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useCan, useMe } from '@/lib/auth';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';
import { ACCESS_LABEL, atLeast, uploadFile, useBacklinks, useCreateDocument, useDocActions, useDocSubscription, useDocument, useFavoriteActions, type DocumentDetail } from './api';
import { DocEditor, type SaveStatus } from './editor/doc-editor';
import { COLLAB_URL, useCollab, type Peer } from './editor/use-collab';
import { useDocSync } from './editor/use-doc-sync';
import { userColor } from './extensions';
import { CommentsPanel } from './panels/comments-panel';
import { ShareDialog } from './panels/share-dialog';
import { VersionsPanel } from './panels/versions-panel';
import { InlineCommentStyles } from './inline-comments/inline-comment-styles';
import { useFocusedThread } from './inline-comments/store';
import { LockBanner, PageInfoPanel, PageOptionsMenuItems } from './page-options';
import { PageReactions } from './reactions';
import { AddChildDatabaseItem } from './add-child-database';

const ICONS = ['📄', '📘', '📗', '📕', '📒', '📝', '📌', '📎', '📊', '📈', '🗂️', '🗓️', '✅', '💡', '🚀', '🎯', '🧭', '🛠️', '⚙️', '🔒', '🏢', '👥', '💬', '📣', '🎨', '🧪', '📦', '💰', '🌱', '⭐'];

export function DocPage({ id }: { id: string }) {
  const query = useDocument(id);
  if (query.isLoading) return <div className="mx-auto max-w-3xl"><LoadingRows rows={8} /></div>;
  if (query.isError || !query.data) return <div className="mx-auto max-w-3xl"><ErrorState error={query.error} /></div>;
  return <DocView key={id} doc={query.data} refetch={query.refetch} />;
}

function DocView({ doc, refetch }: { doc: DocumentDetail; refetch: () => Promise<{ data?: DocumentDetail }> }) {
  const can = useCan();
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  // 문서를 열면 서버가 '최근 본 문서'에 기록한다 → 사이드바 목록 갱신
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ['docs', 'recent'] });
  }, [doc.id, qc]);
  const canComment = atLeast(doc.access, 'COMMENT');
  const cursorUser = { name: me.user.name, color: userColor(me.user.id) };
  // 공동 편집: 별도 서버(NEXT_PUBLIC_COLLAB_URL)가 있으면 그 방식, 없으면 API 동기화 방식
  const hp = useCollab(doc.id, !!COLLAB_URL);
  const ds = useDocSync(doc.id, !COLLAB_URL, cursorUser);
  const collab: CollabView = COLLAB_URL
    ? { status: hp.status, provider: hp.provider ? { document: hp.provider.document, awareness: hp.provider.awareness } : null, peers: hp.peers, pending: false, live: true, readOnly: false }
    : { status: ds.status, provider: ds.provider, peers: ds.peers, pending: ds.pending, live: ds.live, readOnly: ds.readOnly };
  // 잠긴 페이지는 편집 권한자도 읽기 전용 (서버도 저장·동기화·공동 편집 연결에서 강제)
  const editable = atLeast(doc.access, 'EDIT') && can('docs.write') && !collab.readOnly && !doc.lockedAt;
  // 선택 영역 댓글 표시(마크): 편집 가능하면 직접, 아니면 API 동기화 방식에서 댓글 권한으로 (서버가 마크만 바뀐 변경인지 검증)
  const canAnchor = canComment && (editable || (!COLLAB_URL && ds.canAnchor && !!ds.provider));
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const [editorKey, setEditorKey] = useState(0);
  const [overwrite, setOverwrite] = useState<{ version: number; nonce: number } | null>(null);
  const [panel, setPanel] = useState<'comments' | 'versions' | 'info' | null>(null);
  // 본문의 선택 영역 댓글을 누르거나 새로 달면 댓글 패널을 연다
  const focusedThread = useFocusedThread();
  useEffect(() => {
    if (focusedThread) setPanel('comments');
  }, [focusedThread]);
  const [shareOpen, setShareOpen] = useState(false);
  const [snapshot, setSnapshot] = useState(doc); // 에디터 초기화 기준 (재시작 시 최신 문서로 교체)

  const mode: 'collab' | 'rest' | 'pending' = collab.provider ? 'collab' : collab.status === 'connecting' ? 'pending' : 'rest';

  const reload = async () => {
    const res = await refetch();
    if (res.data) setSnapshot(res.data);
    setOverwrite(null);
    setStatus({ kind: 'idle' });
    setEditorKey((k) => k + 1);
  };

  return (
    <div className="flex gap-6">
      <article className={cn('mx-auto min-w-0 flex-1', doc.fullWidth ? 'max-w-none' : 'max-w-3xl', doc.smallText && 'doc-small-text')}>
        <InlineCommentStyles pageId={doc.id} />
        <DocHeader
          doc={doc}
          editable={editable}
          status={status}
          collab={collab}
          mode={mode}
          onShare={() => setShareOpen(true)}
          panel={panel}
          onPanel={(p) => setPanel((cur) => (cur === p ? null : p))}
          onDeleted={() => router.push('/admin/docs')}
        />

        {status.kind === 'conflict' && (
          <div role="alert" className="mb-4 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100 sm:flex-row sm:items-center">
            <AlertTriangle className="size-4 shrink-0" />
            <p className="flex-1">다른 사용자가 이 문서를 먼저 수정했습니다. 최신 내용을 불러오면 저장되지 않은 내 변경 사항은 사라집니다.</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void reload()}>최신 내용 불러오기</Button>
              <Button
                size="sm"
                onClick={async () => {
                  const v = status.currentVersion ?? (await refetch()).data?.version;
                  if (v) setOverwrite({ version: v, nonce: Date.now() });
                }}
              >
                내 내용으로 덮어쓰기
              </Button>
            </div>
          </div>
        )}
        <LockBanner doc={doc} />
        {!editable && !doc.lockedAt && (
          <p className="mb-4 inline-flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> 읽기 전용 · 내 권한: {ACCESS_LABEL[doc.access]}
          </p>
        )}

        <CoverBlock doc={doc} editable={editable} />
        <TitleBlock doc={doc} editable={editable} />
        <PageReactions pageId={doc.id} />

        <div className="mt-6">
          {mode === 'pending' ? (
            <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground" aria-busy="true"><Loader2 className="size-4 animate-spin" /> 실시간 편집 서버에 연결하는 중…</div>
          ) : (
            <DocEditor
              key={`${mode}:${editorKey}`}
              pageId={doc.id}
              content={snapshot.content}
              version={snapshot.version}
              editable={editable}
              collab={mode === 'collab' && collab.provider ? { provider: collab.provider, user: cursorUser } : null}
              onStatus={setStatus}
              overwrite={overwrite}
              inlineComments={{ canComment, canAnchor }}
            />
          )}
        </div>
        <Backlinks pageId={doc.id} />
      </article>

      {panel && (
        <aside
          aria-label={panel === 'comments' ? '댓글' : panel === 'info' ? '페이지 정보' : '버전 기록'}
          className="fixed inset-y-0 right-0 z-40 w-full max-w-sm overflow-y-auto border-l border-border bg-background p-4 shadow-xl xl:sticky xl:top-20 xl:z-auto xl:h-[calc(100vh-7rem)] xl:w-80 xl:shrink-0 xl:rounded-lg xl:border xl:shadow-none"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">{panel === 'comments' ? '댓글' : panel === 'info' ? '페이지 정보' : '버전 기록'}</h2>
            <button type="button" onClick={() => setPanel(null)} className="rounded p-1 hover:bg-muted" aria-label="패널 닫기"><X className="size-4" /></button>
          </div>
          {panel === 'comments' ? (
            <CommentsPanel targetType="PAGE" targetId={doc.id} canComment={canComment} />
          ) : panel === 'info' ? (
            <PageInfoPanel pageId={doc.id} />
          ) : (
            <VersionsPanel
              pageId={doc.id}
              canEdit={editable}
              onRestored={() => {
                if (mode === 'collab') toast.info('복원된 내용이 잠시 후 모든 접속자에게 반영됩니다.');
                else void reload();
              }}
            />
          )}
        </aside>
      )}

      <ShareDialog pageId={doc.id} open={shareOpen} onOpenChange={setShareOpen} canManage={doc.access === 'FULL'} />
    </div>
  );
}

/** 공동 편집 상태 (별도 서버 방식·API 동기화 방식 공통) */
interface CollabView {
  status: 'disabled' | 'connecting' | 'connected' | 'disconnected' | 'unavailable';
  provider: { document: import('yjs').Doc; awareness: import('y-protocols/awareness').Awareness | null } | null;
  peers: Peer[];
  pending: boolean;
  live: boolean;
  readOnly: boolean;
}

function StatusIndicator({ status, collab, mode }: { status: SaveStatus; collab: CollabView; mode: 'collab' | 'rest' | 'pending' }) {
  if (mode === 'collab') {
    if (collab.status === 'disconnected') return <span className="inline-flex items-center gap-1 text-xs text-amber-600" title="연결이 복구되면 변경 내용이 자동으로 합쳐집니다."><CloudOff className="size-3.5" /> 연결 끊김 · 다시 시도 중</span>;
    if (collab.pending) return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> 저장 중</span>;
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={collab.live ? '다른 사람의 편집이 바로 반영됩니다.' : '실시간 연결 없이 몇 초마다 다른 사람의 편집을 확인합니다.'}>
        {collab.live ? <Wifi className="size-3.5 text-green-600" /> : <Check className="size-3.5" />} 저장됨{collab.live ? ' · 실시간' : ''}
      </span>
    );
  }
  if (mode === 'pending') return <span className="text-xs text-muted-foreground">연결 중…</span>;
  switch (status.kind) {
    case 'saving': return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> 저장 중</span>;
    case 'dirty': return <span className="text-xs text-muted-foreground">변경 사항 있음</span>;
    case 'saved': return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={formatDateTime(status.at)}><Check className="size-3.5" /> 저장됨</span>;
    case 'conflict': return <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600"><AlertTriangle className="size-3.5" /> 충돌</span>;
    case 'error': return <span className="inline-flex items-center gap-1 text-xs text-red-600" title={status.message}><AlertTriangle className="size-3.5" /> 저장 실패 · 다시 시도합니다</span>;
    default: return <span className="text-xs text-muted-foreground">자동 저장</span>;
  }
}

function DocHeader({
  doc, editable, status, collab, mode, onShare, panel, onPanel, onDeleted,
}: {
  doc: DocumentDetail;
  editable: boolean;
  status: SaveStatus;
  collab: CollabView;
  mode: 'collab' | 'rest' | 'pending';
  onShare: () => void;
  panel: 'comments' | 'versions' | 'info' | null;
  onPanel: (p: 'comments' | 'versions' | 'info') => void;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const can = useCan();
  const { duplicate, remove, update } = useDocActions();
  const create = useCreateDocument();
  const fav = useFavoriteActions();
  const onError = (e: unknown) => toast.error((e as Error).message);
  return (
    <header className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2">
      <nav aria-label="문서 경로" className="flex w-full min-w-0 items-center gap-1 text-sm text-muted-foreground sm:w-auto sm:flex-1">
        <Link href="/admin/docs" className="min-w-0 truncate hover:text-foreground sm:shrink-0">{doc.workspace?.name ?? '문서'}</Link>
        {doc.breadcrumbs.map((b) => (
          <span key={b.id} className="flex min-w-0 items-center gap-1">
            <span aria-hidden>/</span>
            <Link href={`/admin/docs/${b.id}`} className="truncate hover:text-foreground">{b.icon ? `${b.icon} ` : ''}{b.title || '제목 없음'}</Link>
          </span>
        ))}
        {doc.visibility !== 'WORKSPACE' && <Badge variant="muted" className="ml-1">{doc.visibility === 'PRIVATE' ? <><Lock className="size-3" /> 비공개</> : <><Users className="size-3" /> 제한됨</>}</Badge>}
        {doc.isTemplate && <Badge variant="outline" className="ml-1"><LayoutTemplate className="size-3" /> 템플릿</Badge>}
      </nav>
      <div className="flex items-center gap-1.5">
        <span aria-live="polite"><StatusIndicator status={status} collab={collab} mode={mode} /></span>
        {mode === 'collab' && collab.peers.length > 0 && (
          <div className="ml-1 flex -space-x-1.5" aria-label={`함께 보는 사람 ${collab.peers.length}명`}>
            {collab.peers.slice(0, 4).map((p) => (
              <span key={p.clientId} title={p.name} className="flex size-6 items-center justify-center rounded-full text-[10px] font-semibold text-white ring-2 ring-background" style={{ background: p.color }}>
                {p.name.slice(0, 1)}
              </span>
            ))}
          </div>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={doc.favorite ? '즐겨찾기 해제' : '즐겨찾기에 추가'}
          aria-pressed={!!doc.favorite}
          title={doc.favorite ? '즐겨찾기 해제' : '즐겨찾기에 추가'}
          onClick={() => fav.toggle.mutate({ id: doc.id, on: !doc.favorite }, { onError })}
        >
          <Star className={cn(doc.favorite && 'fill-amber-400 text-amber-500')} />
        </Button>
        <SubscribeButton pageId={doc.id} />
        <Button size="sm" variant="ghost" onClick={onShare}><Share2 /> 공유</Button>
        <Button size="icon-sm" variant={panel === 'comments' ? 'secondary' : 'ghost'} onClick={() => onPanel('comments')} aria-label="댓글" aria-pressed={panel === 'comments'} title="댓글"><MessageSquare /></Button>
        <Button size="icon-sm" variant={panel === 'versions' ? 'secondary' : 'ghost'} onClick={() => onPanel('versions')} aria-label="버전 기록" aria-pressed={panel === 'versions'} title="버전 기록"><History /></Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="문서 메뉴"><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {editable && (
              <DropdownMenuItem onSelect={() => create.mutate({ parentId: doc.id }, { onSuccess: (d) => router.push(`/admin/docs/${d.id}`), onError })}>
                <FilePlus2 /> 하위 문서 추가
              </DropdownMenuItem>
            )}
            {editable && can('databases.write') && <AddChildDatabaseItem pageId={doc.id} />}
            <DropdownMenuItem onSelect={() => router.push(`/admin/docs?view=files&pageId=${doc.id}`)}>
              <Paperclip /> 파일 모아보기
            </DropdownMenuItem>
            {can('docs.write') && (
              <DropdownMenuItem onSelect={() => duplicate.mutate({ id: doc.id, includeChildren: false }, { onSuccess: (r) => router.push(`/admin/docs/${r.id}`), onError })}>
                <Copy /> 복제
              </DropdownMenuItem>
            )}
            {editable && (
              <DropdownMenuItem onSelect={() => update.mutate({ id: doc.id, isTemplate: !doc.isTemplate }, { onSuccess: () => toast.success(doc.isTemplate ? '템플릿에서 해제했습니다.' : '템플릿으로 지정했습니다.'), onError })}>
                <LayoutTemplate /> {doc.isTemplate ? '템플릿 지정 해제' : '템플릿으로 지정'}
              </DropdownMenuItem>
            )}
            {editable && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-red-600" onSelect={() => remove.mutate(doc.id, { onSuccess: (r) => { toast.success(`휴지통으로 이동했습니다${r.count > 1 ? ` (하위 문서 ${r.count - 1}개 포함)` : ''}.`); onDeleted(); }, onError })}>
                  <Trash2 /> 휴지통으로 이동
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <PageOptionsMenuItems doc={doc} onInfo={() => onPanel('info')} />
            <DropdownMenuSeparator />
            <div className="px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
              작성 {doc.createdBy?.name ?? '-'} · {formatDateTime(doc.createdAt)}<br />
              수정 {doc.updatedBy?.name ?? '-'} · {timeAgo(doc.updatedAt)}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

/** 아이콘 + 제목 (디바운스 PATCH, 트리 동기화) */
function TitleBlock({ doc, editable }: { doc: DocumentDetail; editable: boolean }) {
  const { update } = useDocActions();
  const [title, setTitle] = useState(doc.title);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastSaved = useRef(doc.title);

  const commit = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (value === lastSaved.current) return;
    lastSaved.current = value;
    update.mutate({ id: doc.id, title: value }, { onError: (e) => toast.error((e as Error).message) });
  };
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [title]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <div className="group">
      <div className="mb-2 flex items-center gap-2">
        {doc.icon || editable ? (
          <Popover.Root>
            <Popover.Trigger
              disabled={!editable}
              className={cn('rounded-md text-4xl leading-none', editable && 'hover:bg-muted', !doc.icon && 'text-sm text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
              aria-label="아이콘 변경"
            >
              {doc.icon ?? <span className="inline-flex items-center gap-1 px-1.5 py-1"><SmilePlus className="size-4" /> 아이콘 추가</span>}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="start" sideOffset={6} className="z-50 w-72 rounded-lg border border-border bg-background p-2 shadow-lg">
                <div className="grid grid-cols-8 gap-1" role="listbox" aria-label="아이콘">
                  {ICONS.map((i) => (
                    <Popover.Close key={i} asChild>
                      <button type="button" role="option" aria-selected={doc.icon === i} className="rounded p-1 text-xl hover:bg-muted" onClick={() => update.mutate({ id: doc.id, icon: i })}>{i}</button>
                    </Popover.Close>
                  ))}
                </div>
                {doc.icon && (
                  <Popover.Close asChild>
                    <button type="button" className="mt-2 w-full rounded-md border border-border py-1 text-xs hover:bg-muted" onClick={() => update.mutate({ id: doc.id, icon: null })}>아이콘 제거</button>
                  </Popover.Close>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        ) : null}
      </div>
      {/* 편집 가능한 제목은 textarea 이므로 문서 구조용 h1 을 스크린리더에만 제공 */}
      <h1 className="sr-only">{title || '제목 없음'}</h1>
      <textarea
        ref={ref}
        rows={1}
        value={title}
        readOnly={!editable}
        maxLength={300}
        placeholder="제목 없음"
        aria-label="문서 제목"
        onChange={(e) => {
          const v = e.target.value.replace(/\n/g, '');
          setTitle(v);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(v), 700);
        }}
        onBlur={() => commit(title)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(title);
            (document.querySelector('.doc-prose') as HTMLElement | null)?.focus();
          }
        }}
        className="block w-full resize-none overflow-hidden bg-transparent text-3xl font-bold leading-tight tracking-tight placeholder:text-gray-300 focus:outline-none dark:placeholder:text-gray-700 md:text-4xl"
      />
    </div>
  );
}

/** 커버 이미지: 업로드(이미지) → 문서에 연결. 편집 권한이 있으면 바꾸기·제거 */
function CoverBlock({ doc, editable }: { doc: DocumentDetail; editable: boolean }) {
  const { update } = useDocActions();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = () => input.current?.click();
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('이미지 파일만 커버로 쓸 수 있습니다.');
      return;
    }
    setBusy(true);
    try {
      const up = await uploadFile(file, doc.id);
      await update.mutateAsync({ id: doc.id, coverUrl: up.url });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const fileInput = <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void onFile(f); }} />;
  if (!doc.coverUrl) {
    if (!editable) return null;
    return (
      <div className="group/cover -mt-2 mb-1">
        <button type="button" onClick={pick} disabled={busy} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-sm text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover/cover:opacity-100 [@media(hover:none)]:opacity-100">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />} 커버 추가
        </button>
        {fileInput}
      </div>
    );
  }
  return (
    <div className="group/cover relative -mx-4 mb-6 h-40 overflow-hidden rounded-lg bg-muted sm:mx-0 sm:h-52">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={doc.coverUrl} alt="" className="size-full object-cover" />
      {editable && (
        <div className="absolute bottom-2 right-2 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/cover:opacity-100 [@media(hover:none)]:opacity-100">
          <Button size="sm" variant="secondary" onClick={pick} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <ImagePlus />} 커버 바꾸기</Button>
          <Button size="sm" variant="secondary" onClick={() => update.mutate({ id: doc.id, coverUrl: null })}>제거</Button>
        </div>
      )}
      {fileInput}
    </div>
  );
}

/** 이 문서를 @문서 로 언급한 문서 */
function Backlinks({ pageId }: { pageId: string }) {
  const q = useBacklinks(pageId);
  if (!q.data?.length) return null;
  return (
    <section aria-label="이 문서를 언급한 문서" className="mt-12 border-t border-border pt-4">
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Link2 className="size-3.5" /> 이 문서를 언급한 문서 {q.data.length}개</h2>
      <ul className="flex flex-wrap gap-2">
        {q.data.map((p) => (
          <li key={p.id}>
            <Link href={`/admin/docs/${p.id}`} className="inline-flex max-w-xs items-center gap-1.5 rounded-md border border-border px-2 py-1 text-sm hover:bg-muted">
              <span aria-hidden>{p.icon ?? '📄'}</span>
              <span className="truncate">{p.title || '제목 없음'}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 15단계: 문서 변경 알림 받기 (구독). 다른 사람이 이 문서를 고치면 알림함으로 (30분에 한 번까지) */
function SubscribeButton({ pageId }: { pageId: string }) {
  const sub = useDocSubscription(pageId);
  const on = sub.subscribed;
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      disabled={sub.loading || sub.toggle.isPending}
      aria-pressed={on}
      aria-label={on ? '변경 알림 끄기' : '변경 알림 받기'}
      title={on ? '이 문서 변경 알림을 받는 중 (누르면 끄기)' : '이 문서가 바뀌면 알림 받기'}
      onClick={() =>
        sub.toggle.mutate(!on, {
          onSuccess: (r) => toast.success(r.subscribed ? '이 문서가 바뀌면 알림함으로 알려 드립니다 (30분에 한 번까지).' : '변경 알림을 껐습니다.'),
          onError: (e) => toast.error((e as Error).message),
        })
      }
    >
      {on ? <BellRing className="text-primary" /> : <Bell />}
    </Button>
  );
}
