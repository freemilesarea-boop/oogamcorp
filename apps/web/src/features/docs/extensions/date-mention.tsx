'use client';
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { AlarmClock, CalendarDays, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { formatDateMention, kstToday, newReminderId, ymd } from './date-parse';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    dateMention: {
      /** 날짜 멘션 삽입 (리마인더 선택) */
      insertDateMention: (attrs: { date: string; time?: string | null; reminder?: boolean }) => ReturnType;
    };
  }
}

export interface DateMentionOptions {
  /** 리마인더를 거는 사람 (현재 사용자). 없으면 리마인더를 켤 수 없음 */
  currentUserId: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * 15단계: 인라인 날짜 멘션. '@내일', '@12/25 15:00', '@리마인더' 로 넣는다.
 * 리마인더를 켜면 그 시각(시간이 없으면 09:00 KST)에 건 사람에게 알림함·메신저 '오감 알림'으로 알려 준다.
 * 노드 JSON: { type: 'dateMention', attrs: { date, time, reminder, reminderId, remindUserId } }
 */
export const DateMention = Node.create<DateMentionOptions>({
  name: 'dateMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { currentUserId: null };
  },
  addAttributes() {
    return {
      date: { default: null, parseHTML: (el) => { const v = el.getAttribute('data-date'); return v && DATE_RE.test(v) ? v : null; } },
      time: { default: null, parseHTML: (el) => { const v = el.getAttribute('data-time'); return v && TIME_RE.test(v) ? v : null; } },
      reminder: { default: false, parseHTML: (el) => el.getAttribute('data-reminder') === 'true' },
      reminderId: { default: null, parseHTML: (el) => el.getAttribute('data-reminder-id') || null },
      remindUserId: { default: null, parseHTML: (el) => el.getAttribute('data-remind-user') || null },
    };
  },
  parseHTML() {
    return [{ tag: 'time[data-type="date-mention"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const a = node.attrs;
    return [
      'time',
      mergeAttributes(
        {
          'data-type': 'date-mention',
          class: 'date-mention',
          datetime: a.date ?? '',
          'data-date': a.date ?? '',
          'data-time': a.time ?? '',
          'data-reminder': String(!!a.reminder),
          'data-reminder-id': a.reminderId ?? '',
          'data-remind-user': a.remindUserId ?? '',
        },
        { class: HTMLAttributes.class },
      ),
      a.date ? `${a.reminder ? '⏰ ' : ''}${formatDateMention(a.date, a.time)}` : '날짜',
    ];
  },
  renderText({ node }) {
    return node.attrs.date ? formatDateMention(node.attrs.date, node.attrs.time) : '';
  },
  addCommands() {
    return {
      insertDateMention:
        ({ date, time = null, reminder = false }) =>
        ({ commands }) => {
          const me = this.options.currentUserId;
          const on = reminder && !!me;
          return commands.insertContent([
            { type: this.name, attrs: { date, time: on && !time ? '09:00' : time, reminder: on, reminderId: on ? newReminderId() : null, remindUserId: on ? me : null } },
            { type: 'text', text: ' ' },
          ]);
        },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(DateMentionView, {
      as: 'span',
      stopEvent: ({ event }) => !!(event.target as HTMLElement | null)?.closest('[data-date-popover]'),
    });
  },
});

function DateMentionView({ node, editor, updateAttributes, extension, selected }: NodeViewProps) {
  const a = node.attrs as { date: string | null; time: string | null; reminder: boolean; reminderId: string | null; remindUserId: string | null };
  const me = (extension.options as DateMentionOptions).currentUserId;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const editable = editor.isEditable;
  const today = kstToday();
  const todayStr = ymd(today.y, today.m, today.d);
  const overdue = !!a.date && a.date < todayStr;
  const othersReminder = a.reminder && !!a.remindUserId && a.remindUserId !== me;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as globalThis.Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const setReminder = (on: boolean) => {
    if (on) {
      if (!me) return;
      updateAttributes({ reminder: true, reminderId: a.reminderId ?? newReminderId(), remindUserId: me, time: a.time ?? '09:00' });
    } else {
      updateAttributes({ reminder: false, reminderId: null, remindUserId: null });
    }
  };

  const label = a.date ? formatDateMention(a.date, a.time) : '날짜 선택';
  return (
    <NodeViewWrapper as="span" ref={wrapRef} className="relative inline-block">
      <button
        type="button"
        contentEditable={false}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => editable && setOpen((v) => !v)}
        title={a.reminder ? (othersReminder ? '다른 사람이 건 리마인더' : '리마인더가 켜져 있습니다') : '날짜'}
        className={cn(
          'date-mention inline-flex items-center gap-1 rounded px-1 align-baseline text-[0.95em]',
          overdue && a.reminder ? 'text-red-600 dark:text-red-400' : 'text-primary',
          selected && 'ring-2 ring-primary/40',
          editable ? 'cursor-pointer hover:bg-muted' : 'cursor-default',
        )}
      >
        {a.reminder ? <AlarmClock className="size-3.5" aria-label="리마인더" /> : <CalendarDays className="size-3.5" aria-hidden />}
        {label}
      </button>
      {open && editable && (
        <span
          data-date-popover
          contentEditable={false}
          className="absolute left-0 top-full z-50 mt-1 block w-64 rounded-lg border border-border bg-background p-3 text-sm text-foreground shadow-xl"
        >
          <span className="mb-2 flex items-center justify-between">
            <span className="font-medium">날짜·리마인더</span>
            <button type="button" aria-label="닫기" onClick={() => setOpen(false)} className="rounded p-0.5 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
          </span>
          <label className="mb-2 block">
            <span className="mb-1 block text-xs text-muted-foreground">날짜</span>
            <input
              type="date"
              value={a.date ?? ''}
              onChange={(e) => DATE_RE.test(e.target.value) && updateAttributes({ date: e.target.value })}
              className="w-full rounded-md border border-border bg-background px-2 py-1"
            />
          </label>
          <label className="mb-2 block">
            <span className="mb-1 block text-xs text-muted-foreground">시각 (선택)</span>
            <span className="flex gap-1">
              <input
                type="time"
                value={a.time ?? ''}
                onChange={(e) => updateAttributes({ time: TIME_RE.test(e.target.value) ? e.target.value : null })}
                className="w-full rounded-md border border-border bg-background px-2 py-1"
              />
              {a.time && !a.reminder && (
                <button type="button" onClick={() => updateAttributes({ time: null })} className="shrink-0 rounded-md border border-border px-2 text-xs hover:bg-muted">지우기</button>
              )}
            </span>
          </label>
          <label className={cn('flex items-start gap-2 rounded-md border border-border p-2', (othersReminder || !me) && 'opacity-60')}>
            <input type="checkbox" className="mt-0.5" checked={!!a.reminder} disabled={othersReminder || !me} onChange={(e) => setReminder(e.target.checked)} />
            <span>
              <span className="block font-medium">리마인더 받기</span>
              <span className="block text-xs text-muted-foreground">
                {othersReminder
                  ? '다른 사람이 건 리마인더입니다. 날짜를 바꾸면 그 사람에게 바뀐 시각에 알립니다.'
                  : '그 시각에 알림함과 메신저 ‘오감 알림’으로 알려 드립니다. 시각이 없으면 오전 9시.'}
              </span>
            </span>
          </label>
        </span>
      )}
    </NodeViewWrapper>
  );
}
