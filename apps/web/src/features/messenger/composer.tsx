'use client';
import { Paperclip, Send, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Avatar, Spinner } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import { uploadAttachment, type Attachment, type UserLite } from './api';
import { ALL_MENTIONS, collectMentions, formatBytes, mentionQuery } from './format';

const MAX_FILES = 10;

export interface ComposerSubmit {
  body: string;
  mentionIds: string[];
  mentionAll: boolean;
  fileIds: string[];
}

export function Composer({
  roomId, members, placeholder, onSubmit, allowFiles, allowAll, initial = '', autoFocus, onCancel, submitLabel = '보내기',
}: {
  roomId: string;
  members: UserLite[];
  placeholder: string;
  onSubmit: (v: ComposerSubmit) => Promise<unknown>;
  allowFiles: boolean;
  allowAll: boolean;
  initial?: string;
  autoFocus?: boolean;
  onCancel?: () => void;
  submitLabel?: string;
}) {
  const [text, setText] = useState(initial);
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [sending, setSending] = useState(false);
  const [mq, setMq] = useState<{ start: number; query: string } | null>(null);
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const draftKey = `oogam-draft:${roomId}`;

  // 방별 임시 저장
  useEffect(() => {
    if (initial) return;
    setText(sessionStorage.getItem(draftKey) ?? '');
    setFiles([]);
    setPicked([]);
  }, [draftKey, initial]);
  useEffect(() => {
    if (initial) return;
    if (text) sessionStorage.setItem(draftKey, text);
    else sessionStorage.removeItem(draftKey);
  }, [text, draftKey, initial]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus, roomId]);

  const options = useMemo(() => {
    if (!mq) return [];
    const q = mq.query.toLowerCase();
    const people = members.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8).map((m) => ({ key: m.id, label: m.name, user: m as UserLite | null }));
    const all = allowAll ? ALL_MENTIONS.map((t) => t.slice(1)).filter((t) => t.includes(q)).map((t) => ({ key: t, label: t, user: null })) : [];
    return [...people, ...all];
  }, [mq, members, allowAll]);

  const pick = (o: { key: string; label: string; user: UserLite | null }) => {
    if (!mq) return;
    const before = text.slice(0, mq.start);
    const after = text.slice(ref.current?.selectionStart ?? text.length);
    const next = `${before}@${o.label} ${after}`;
    setText(next);
    if (o.user) setPicked((p) => [...p.filter((x) => x.id !== o.user!.id), { id: o.user!.id, name: o.user!.name }]);
    setMq(null);
    requestAnimationFrame(() => {
      const pos = before.length + o.label.length + 2;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };

  const addFiles = async (list: FileList | File[]) => {
    const arr = Array.from(list);
    if (!arr.length) return;
    if (files.length + arr.length > MAX_FILES) {
      toast.error(`파일은 한 번에 ${MAX_FILES}개까지 보낼 수 있습니다.`);
      return;
    }
    for (const f of arr) {
      setUploading((n) => n + 1);
      const key = `${f.name}:${f.size}:${f.lastModified}`;
      try {
        const a = await uploadAttachment(roomId, f, (loaded, total) => setProgress((p) => ({ ...p, [key]: Math.floor((loaded / total) * 100) })));
        setFiles((cur) => [...cur, a]);
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`);
      } finally {
        setProgress((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)));
        setUploading((n) => n - 1);
      }
    }
  };

  const submit = async () => {
    const body = text.trim();
    if ((!body && files.length === 0) || sending || uploading) return;
    setSending(true);
    const { mentionIds, mentionAll } = collectMentions(body, picked);
    const sent = { text, files, picked };
    // 새 메시지는 입력창을 바로 비운다 (메시지는 화면에 먼저 나타나고, 실패하면 입력 내용을 되돌린다)
    if (!initial) {
      setText('');
      setFiles([]);
      setPicked([]);
      sessionStorage.removeItem(draftKey);
    }
    try {
      await onSubmit({ body, mentionIds, mentionAll: allowAll && mentionAll, fileIds: sent.files.map((f) => f.id) });
      if (initial) {
        setText('');
        setFiles([]);
        setPicked([]);
      }
    } catch {
      /* 오류 토스트는 mutation 에서 */
      if (!initial) {
        setText((cur) => (cur ? cur : sent.text));
        setFiles((cur) => (cur.length ? cur : sent.files));
        setPicked((cur) => (cur.length ? cur : sent.picked));
      }
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };

  return (
    <div
      className="relative rounded-lg border border-border bg-background focus-within:ring-2 focus-within:ring-ring/15"
      onDragOver={(e) => allowFiles && e.preventDefault()}
      onDrop={(e) => {
        if (!allowFiles || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void addFiles(e.dataTransfer.files);
      }}
    >
      {mq && options.length > 0 && (
        <ul role="listbox" aria-label="멘션할 사람" className="absolute bottom-full left-2 z-20 mb-1 w-64 overflow-hidden rounded-md border border-border bg-background py-1 shadow-lg">
          {options.map((o, i) => (
            <li key={o.key} role="option" aria-selected={i === sel}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); pick(o); }}
                className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm', i === sel ? 'bg-muted' : 'hover:bg-muted')}
              >
                {o.user ? <Avatar name={o.user.name} src={o.user.avatarUrl} className="size-5" /> : <span className="flex size-5 items-center justify-center text-xs">@</span>}
                <span>{o.label}</span>
                {!o.user && <span className="ml-auto text-xs text-muted-foreground">모두에게 알림</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(files.length > 0 || uploading > 0) && (
        <div className="flex flex-wrap gap-1.5 border-b border-border p-2">
          {files.map((f) => (
            <span key={f.id} className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs">
              <span className="max-w-[180px] truncate">{f.originalName}</span>
              <span className="text-muted-foreground">{formatBytes(f.size)}</span>
              <button type="button" onClick={() => setFiles((cur) => cur.filter((x) => x.id !== f.id))} aria-label={`${f.originalName} 빼기`}><X className="size-3" /></button>
            </span>
          ))}
          {uploading > 0 && <span className="inline-flex items-center gap-1.5 px-2 text-xs text-muted-foreground"><Spinner className="size-3" />올리는 중…{Object.values(progress).length > 0 && ` ${Math.min(...Object.values(progress))}%`}</span>}
        </div>
      )}
      <div className="flex items-end gap-1 p-1.5">
        {allowFiles && (
          <>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
            <button type="button" onClick={() => fileRef.current?.click()} className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="파일 첨부">
              <Paperclip className="size-4" />
            </button>
          </>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label="메시지 입력"
          maxLength={4000}
          className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-[14px] outline-none placeholder:text-muted-foreground"
          onChange={(e) => {
            setText(e.target.value);
            setMq(mentionQuery(e.target.value, e.target.selectionStart));
            setSel(0);
          }}
          onPaste={(e) => {
            if (allowFiles && e.clipboardData.files.length) {
              e.preventDefault();
              void addFiles(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            if (mq && options.length) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % options.length); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + options.length) % options.length); return; }
              if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) { e.preventDefault(); pick(options[sel]); return; }
              if (e.key === 'Escape') { setMq(null); return; }
            }
            if (e.key === 'Escape' && onCancel) { onCancel(); return; }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {onCancel && <button type="button" onClick={onCancel} className="rounded px-2 py-2 text-xs text-muted-foreground hover:bg-muted">취소</button>}
        <button
          type="button"
          onClick={() => void submit()}
          disabled={sending || uploading > 0 || (!text.trim() && files.length === 0)}
          className="flex h-9 items-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-40"
          aria-label={submitLabel}
        >
          {sending ? <Spinner className="size-3.5" /> : <Send className="size-4" />}
          <span className="sr-only sm:not-sr-only">{submitLabel}</span>
        </button>
      </div>
    </div>
  );
}
