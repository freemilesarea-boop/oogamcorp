'use client';
import * as Popover from '@radix-ui/react-popover';
import { SmilePlus } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { ReactionSummary } from './api';
import { QUICK_EMOJIS, usePageReactions, useTogglePageReaction } from './share-api';

/** 이모지 반응 줄: 누른 사람 수·누가 눌렀는지(툴팁), 내 반응은 강조. 다시 누르면 취소 */
export function ReactionBar({ reactions, onToggle, disabled, size = 'md', label = '반응 추가' }: {
  reactions: ReactionSummary[];
  onToggle: (emoji: string) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  label?: string;
}) {
  const pill = size === 'sm' ? 'h-6 px-1.5 text-xs' : 'h-7 px-2 text-sm';
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="반응">
      {reactions.map((r) => {
        const who = r.users.map((u) => u.name).join(', ');
        return (
          <button
            key={r.emoji}
            type="button"
            disabled={disabled}
            aria-pressed={r.mine}
            title={who ? `${who}` : undefined}
            aria-label={`${r.emoji} ${r.count}명${who ? `: ${who}` : ''}${r.mine ? ' (내 반응, 누르면 취소)' : ''}`}
            onClick={() => onToggle(r.emoji)}
            className={cn('inline-flex items-center gap-1 rounded-full border tabular-nums transition-colors', pill, r.mine ? 'border-blue-400 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100' : 'border-border hover:bg-muted')}
          >
            <span aria-hidden>{r.emoji}</span>
            <span>{r.count}</span>
          </button>
        );
      })}
      {!disabled && (
        <Popover.Root>
          <Popover.Trigger className={cn('inline-flex items-center justify-center rounded-full border border-dashed border-border text-muted-foreground hover:bg-muted hover:text-foreground', size === 'sm' ? 'size-6' : 'size-7')} aria-label={label} title={label}>
            <SmilePlus className="size-3.5" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content sideOffset={6} align="start" className="z-50 flex gap-0.5 rounded-lg border border-border bg-background p-1 shadow-lg">
              {QUICK_EMOJIS.map((e) => (
                <Popover.Close key={e} asChild>
                  <button type="button" className="rounded-md p-1.5 text-lg leading-none hover:bg-muted" aria-label={`${e} 반응`} onClick={() => onToggle(e)}>{e}</button>
                </Popover.Close>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

/** 문서 자체에 대한 빠른 반응 (노션처럼 제목 아래) */
export function PageReactions({ pageId }: { pageId: string }) {
  const q = usePageReactions(pageId);
  const toggle = useTogglePageReaction(pageId);
  return (
    <div className="mt-2" data-testid="page-reactions">
      <ReactionBar reactions={q.data ?? []} onToggle={(e) => toggle.mutate(e, { onError: (err) => toast.error((err as Error).message) })} label="이 문서에 반응 남기기" />
    </div>
  );
}
