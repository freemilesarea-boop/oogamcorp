'use client';
import { Bell, CheckSquare, Copy, Download, FileText, Link2, MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, SmilePlus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { createContext, useContext, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Avatar } from '@/components/ui/misc';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { hasThumb, thumbUrl } from '@/features/docs/media/file-types';
import type { Attachment, ChatMessage, RoomDetail } from './api';
import { formatBytes, internalLinkLabel, timeLabel, tokenize } from './format';

export const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];

export interface MessageActions {
  onReact: (m: ChatMessage, emoji: string) => void;
  onReply?: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
  onPin?: (m: ChatMessage) => void;
  onTask?: (m: ChatMessage) => void;
}

export function MessageBody({ m, members }: { m: ChatMessage; members: { id: string; name: string }[] }) {
  const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
  const segs = useMemo(() => {
    const mentioned = members.filter((u) => m.mentions.includes(u.id));
    return tokenize(m.body, mentioned, m.mentionAll, origin);
  }, [m.body, m.mentions, m.mentionAll, members, origin]);
  const cards = segs.filter((s) => s.type === 'link' && s.internal).slice(0, 3);
  return (
    <>
      <div className="whitespace-pre-wrap break-words text-[14px] leading-relaxed">
        {segs.map((s, i) =>
          s.type === 'text' ? <span key={i}>{s.text}</span>
            : s.type === 'mention' ? <span key={i} className="rounded bg-accent/15 px-0.5 font-medium text-accent">{s.text}</span>
            : s.internal ? <Link key={i} href={s.href} className="text-accent underline underline-offset-2">{s.text}</Link>
            : <a key={i} href={s.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-2">{s.text}</a>,
        )}
      </div>
      {cards.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {cards.map((c, i) => c.type === 'link' && (
            <Link key={i} href={c.href} className="inline-flex max-w-xs items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-xs hover:bg-muted">
              <Link2 className="size-3.5 shrink-0" />
              <span className="font-medium">{internalLinkLabel(c.href) ?? '사내 링크'}</span>
              <span className="truncate text-muted-foreground">{c.href}</span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

/** 사진 보기 열기 — 방(또는 스레드)에 있는 사진을 모아 넘겨 볼 수 있게 MessageList 가 제공한다 */
export const ImageViewerContext = createContext<((attachmentId: string) => void) | null>(null);

export function isImageAttachment(a: Attachment): boolean {
  const mime = a.detectedMime ?? a.mimeType;
  return mime.startsWith('image/') && mime !== 'image/svg+xml' && a.downloadable;
}

function Attachments({ m }: { m: ChatMessage }) {
  const openViewer = useContext(ImageViewerContext);
  if (!m.attachments.length) return null;
  const images = m.attachments.filter(isImageAttachment);
  const files = m.attachments.filter((a) => !isImageAttachment(a));
  const multi = images.length > 1;
  return (
    <div className="mt-1.5 space-y-2">
      {images.length > 0 && (
        <div className={cn(multi ? 'grid max-w-[min(360px,80vw)] gap-1' : 'flex', multi && (images.length === 2 || images.length === 4 ? 'grid-cols-2' : 'grid-cols-3'))}>
          {images.map((a) => {
            const img = (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={thumbUrl(a.id, 480, a.detectedMime ?? a.mimeType)}
                srcSet={hasThumb(a.detectedMime ?? a.mimeType) ? `${thumbUrl(a.id, 480, a.detectedMime ?? a.mimeType)} 1x, ${thumbUrl(a.id, 960, a.detectedMime ?? a.mimeType)} 2x` : undefined}
                alt={a.originalName}
                loading="lazy"
                decoding="async"
                className={multi ? 'aspect-square size-full object-cover' : 'max-h-56 max-w-[min(320px,70vw)] object-contain'}
              />
            );
            const cls = 'block overflow-hidden rounded-md border border-border transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
            return openViewer ? (
              <button key={a.id} type="button" className={cls} onClick={() => openViewer(a.id)} aria-label={`사진 크게 보기: ${a.originalName}`} data-chat-image={a.id}>
                {img}
              </button>
            ) : (
              <a key={a.id} href={a.url} target="_blank" rel="noopener noreferrer" className={cls}>{img}</a>
            );
          })}
        </div>
      )}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((a) => (
            <a key={a.id} href={a.downloadable ? a.url : undefined} className={cn('flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm', a.downloadable ? 'hover:bg-muted' : 'opacity-60')} download={a.originalName}>
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="max-w-[220px] truncate">{a.originalName}</span>
              <span className="text-xs text-muted-foreground">{formatBytes(a.size)}</span>
              {a.downloadable ? <Download className="size-3.5 text-muted-foreground" /> : <span className="text-xs">검사 대기</span>}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function MessageItem({
  m, room, compact, actions, highlight, readCount, canModerate,
}: {
  m: ChatMessage;
  room: RoomDetail;
  compact: boolean;
  actions: MessageActions;
  highlight?: boolean;
  /** 내 메시지를 아직 읽지 않은 사람 수 (DM·그룹) */
  readCount?: number | null;
  canModerate: boolean;
}) {
  const [picker, setPicker] = useState(false);
  const canAct = room.canPost && !m.deleted && !m.system && !m.pending;
  const copyLink = () => {
    navigator.clipboard?.writeText(`${window.location.origin}/admin/messenger?room=${m.roomId}&msg=${m.id}`).then(() => toast.success('메시지 링크를 복사했습니다.'), () => undefined);
  };
  return (
    <div id={`msg-${m.id}`} data-pending={m.pending ? '' : undefined} className={cn('group relative flex gap-2.5 px-4 py-0.5 hover:bg-muted/40', !compact && 'mt-2.5 pt-1', highlight && 'bg-accent/10', m.pending && 'opacity-60')}>
      <div className="w-8 shrink-0">
        {!compact && (m.system ? (
          <span className="flex size-8 items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-ink"><Bell className="size-4" /></span>
        ) : <Avatar name={m.author?.name ?? '알 수 없음'} src={m.author?.avatarUrl} className="size-8" />)}
      </div>
      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex items-baseline gap-2">
            <span className="text-[13.5px] font-semibold">{m.system ? '오감 알림' : m.author?.name ?? '알 수 없음'}</span>
            <time className="text-[11px] text-muted-foreground" dateTime={m.createdAt}>{timeLabel(m.createdAt)}</time>
            {m.pinned && <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground"><Pin className="size-3" />고정됨</span>}
          </div>
        )}
        {m.deleted ? (
          <p className="text-[13px] italic text-muted-foreground">삭제된 메시지입니다.</p>
        ) : (
          <>
            {m.body && <MessageBody m={m} members={room.members} />}
            {m.system && m.link && <Link href={m.link} className="mt-1 inline-block text-[13px] text-accent underline underline-offset-2">바로 가기</Link>}
            <Attachments m={m} />
            {m.editedAt && <span className="text-[11px] text-muted-foreground"> (수정됨)</span>}
          </>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {m.reactions.map((r) => (
            <button
              key={r.emoji}
              disabled={!canAct}
              onClick={() => actions.onReact(m, r.emoji)}
              title={r.users.join(', ')}
              className={cn('mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs', r.mine ? 'border-accent/60 bg-accent/10' : 'border-border hover:bg-muted')}
              aria-label={`${r.emoji} 반응 ${r.count}명${r.mine ? ', 내가 남김' : ''}`}
            >
              <span>{r.emoji}</span><span>{r.count}</span>
            </button>
          ))}
          {m.replyCount > 0 && actions.onReply && (
            <button onClick={() => actions.onReply!(m)} className="mt-1 inline-flex items-center gap-1 rounded px-1 text-xs font-medium text-accent hover:underline">
              <MessageSquare className="size-3.5" />답글 {m.replyCount}개
            </button>
          )}
          {m.pending && <span className="ml-auto mt-1 text-[11px] text-muted-foreground">보내는 중…</span>}
          {m.mine && !m.pending && readCount != null && !m.deleted && (
            <span className="ml-auto mt-1 text-[11px] text-muted-foreground">{readCount === 0 ? '읽음' : `안 읽음 ${readCount}`}</span>
          )}
        </div>
      </div>
      {canAct && (
        <div className={cn('absolute -top-3 right-4 flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5 shadow-sm', picker ? 'flex' : 'hidden group-hover:flex group-focus-within:flex')}>
          {QUICK_EMOJIS.slice(0, 3).map((e) => (
            <button key={e} onClick={() => actions.onReact(m, e)} className="rounded px-1.5 py-0.5 text-sm hover:bg-muted" aria-label={`${e} 반응`}>{e}</button>
          ))}
          <DropdownMenu onOpenChange={setPicker}>
            <DropdownMenuTrigger className="rounded p-1 hover:bg-muted" aria-label="다른 반응"><SmilePlus className="size-4" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="flex gap-0.5 p-1">
              {QUICK_EMOJIS.map((e) => (
                <DropdownMenuItem key={e} onSelect={() => actions.onReact(m, e)} className="px-1.5 text-base">{e}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {actions.onReply && !m.parentId && (
            <button onClick={() => actions.onReply!(m)} className="rounded p-1 hover:bg-muted" aria-label="스레드에 답글"><MessageSquare className="size-4" /></button>
          )}
          <DropdownMenu onOpenChange={setPicker}>
            <DropdownMenuTrigger className="rounded p-1 hover:bg-muted" aria-label="메시지 메뉴"><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {actions.onPin && !m.parentId && (
                <DropdownMenuItem onSelect={() => actions.onPin!(m)}>{m.pinned ? <><PinOff className="size-4" />고정 해제</> : <><Pin className="size-4" />채널에 고정</>}</DropdownMenuItem>
              )}
              {actions.onTask && <DropdownMenuItem onSelect={() => actions.onTask!(m)}><CheckSquare className="size-4" />업무로 만들기</DropdownMenuItem>}
              <DropdownMenuItem onSelect={copyLink}><Copy className="size-4" />링크 복사</DropdownMenuItem>
              {(m.mine || canModerate) && <DropdownMenuSeparator />}
              {m.mine && <DropdownMenuItem onSelect={() => actions.onEdit(m)}><Pencil className="size-4" />수정</DropdownMenuItem>}
              {(m.mine || canModerate) && <DropdownMenuItem className="text-danger" onSelect={() => actions.onDelete(m)}><Trash2 className="size-4" />삭제</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
