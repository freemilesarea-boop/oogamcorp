'use client';
import type { Editor } from '@tiptap/react';
import type { EditorState } from '@tiptap/pm/state';
import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { toast } from 'sonner';
import { primeFileStatus } from './file-status';
import { ACCEPT, fileUrl, formatBytes, guessMime, mediaKind } from './file-types';
import { GALLERY_ADD_EVENT, cleanImages } from './image-gallery';
import type { MediaPickKind } from './slash-items';
import { addPlaceholder, findPlaceholder, removePlaceholder } from './upload-placeholder';
import { uploadDirect, UploadAbortedError, type MediaFile } from './upload-client';

/** 동시에 올리는 파일 수 */
const CONCURRENCY = 3;

type Mode = 'auto' | 'file' | 'gallery-append';

/** 삽입 위치를 블록 경계로 맞춘다 (문단 중간이면 그 문단 뒤, 빈 문단이면 그 자리) */
export function blockInsertPos(state: EditorState, pos: number): number {
  const p = Math.max(0, Math.min(pos, state.doc.content.size));
  const $p = state.doc.resolve(p);
  if ($p.parent.isTextblock && $p.depth > 0) return $p.parent.content.size === 0 ? $p.before() : $p.after();
  return p;
}

/** 업로드 결과 → 편집기 노드 JSON */
export function nodeForFile(f: MediaFile, mode: Mode): Record<string, unknown> {
  const mime = f.detectedMime ?? f.mimeType;
  const kind = mode === 'file' ? 'file' : mediaKind(mime);
  const base = { fileId: f.id, name: f.originalName, size: f.size, mime };
  if (kind === 'image') return { type: 'image', attrs: { src: fileUrl(f.id), alt: f.originalName, fileId: f.id } };
  if (kind === 'video') return { type: 'videoBlock', attrs: base };
  if (kind === 'audio') return { type: 'audioBlock', attrs: base };
  if (kind === 'pdf') return { type: 'pdfBlock', attrs: base };
  return { type: 'fileAttachment', attrs: { href: fileUrl(f.id), name: f.originalName, size: f.size, mime, fileId: f.id } };
}

/** 자리 표시 DOM (React 밖 — 데코레이션 위젯) */
function placeholderDom(label: string, handlers: { cancel: () => void; retry: () => void; dismiss: () => void }) {
  const root = document.createElement('div');
  root.setAttribute('contenteditable', 'false');
  root.setAttribute('data-upload-placeholder', '');
  root.setAttribute('role', 'status');
  root.className = 'my-2 flex items-center gap-3 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5 text-sm';
  const body = document.createElement('div');
  body.className = 'min-w-0 flex-1';
  const name = document.createElement('div');
  name.className = 'truncate font-medium';
  name.textContent = label;
  const info = document.createElement('div');
  info.className = 'mt-0.5 text-xs text-muted-foreground tabular-nums';
  info.textContent = '업로드 준비 중…';
  const bar = document.createElement('div');
  bar.className = 'mt-1.5 h-1 overflow-hidden rounded-full bg-border';
  const fill = document.createElement('div');
  fill.className = 'h-full bg-foreground transition-[width] duration-200';
  fill.style.width = '0%';
  bar.append(fill);
  body.append(name, info, bar);
  const btn = (text: string, fn: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-muted';
    b.textContent = text;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', fn);
    return b;
  };
  const cancel = btn('취소', handlers.cancel);
  const retry = btn('다시 시도', handlers.retry);
  const dismiss = btn('닫기', handlers.dismiss);
  retry.hidden = true;
  dismiss.hidden = true;
  root.append(body, retry, dismiss, cancel);
  return {
    root,
    progress(loaded: number, total: number) {
      const pct = total ? Math.floor((loaded / total) * 100) : 0;
      fill.style.width = `${pct}%`;
      info.textContent = loaded >= total ? '확인 중… (보안 검사)' : `업로드 중 ${pct}% · ${formatBytes(loaded) || '0 B'} / ${formatBytes(total)}`;
    },
    failed(msg: string) {
      info.textContent = msg;
      info.className = 'mt-0.5 text-xs text-red-600';
      fill.style.width = '0%';
      cancel.hidden = true;
      retry.hidden = false;
      dismiss.hidden = false;
    },
    restart() {
      info.className = 'mt-0.5 text-xs text-muted-foreground tabular-nums';
      info.textContent = '다시 시도하는 중…';
      cancel.hidden = false;
      retry.hidden = true;
      dismiss.hidden = true;
    },
  };
}

/**
 * 편집기 파일 업로드: 끌어다 놓기·붙여넣기·슬래시 메뉴·도구 막대.
 * 여러 파일 동시 업로드(3개씩), 진행률·취소·다시 시도, 이미지 여러 장은 갤러리로 묶는다.
 */
export function useMediaUpload(editorRef: MutableRefObject<Editor | null>, pageId: string) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickRef = useRef<{ mode: Mode; galleryPos?: number; forceGallery?: boolean }>({ mode: 'auto' });
  const controllers = useRef(new Set<AbortController>());
  const running = useRef(0);
  const waiters = useRef<(() => void)[]>([]);

  useEffect(() => {
    const set = controllers.current;
    return () => set.forEach((c) => c.abort());
  }, []);

  const slot = useCallback(async () => {
    if (running.current >= CONCURRENCY) await new Promise<void>((r) => waiters.current.push(r));
    running.current += 1;
    return () => {
      running.current -= 1;
      waiters.current.shift()?.();
    };
  }, []);

  /** 파일 하나(또는 갤러리 묶음)를 자리 표시와 함께 업로드한 뒤 블록 삽입 */
  const run = useCallback(
    (files: File[], at: number, insert: (results: MediaFile[], pos: number) => void, label: string) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let ctrl = new AbortController();
      const total = files.reduce((s, f) => s + f.size, 0);
      const ui = placeholderDom(label, {
        cancel: () => ctrl.abort(),
        retry: () => void attempt(),
        dismiss: () => drop(),
      });
      const drop = () => {
        const e = editorRef.current;
        if (e && !e.isDestroyed) e.view.dispatch(removePlaceholder(e.state.tr, id));
      };
      ed.view.dispatch(addPlaceholder(ed.state.tr, id, at, ui.root));
      const attempt = async () => {
        ctrl = new AbortController();
        controllers.current.add(ctrl);
        ui.restart();
        const loadedBy = new Map<number, number>();
        const results: MediaFile[] = [];
        const errors: string[] = [];
        try {
          await Promise.all(files.map(async (f, i) => {
            const release = await slot();
            try {
              const r = await uploadDirect(f, {
                target: { targetType: 'PAGE', targetId: pageId },
                signal: ctrl.signal,
                onProgress: (n) => {
                  loadedBy.set(i, n);
                  ui.progress([...loadedBy.values()].reduce((s, v) => s + v, 0), total);
                },
              });
              primeFileStatus(r.id, { status: r.downloadable ? 'ok' : 'blocked', name: r.originalName, size: r.size, mime: r.detectedMime ?? r.mimeType });
              results[i] = r;
            } catch (e) {
              if (e instanceof UploadAbortedError) throw e;
              errors.push(files.length > 1 ? `${f.name}: ${(e as Error).message}` : (e as Error).message);
            } finally {
              release();
            }
          }));
        } catch (e) {
          controllers.current.delete(ctrl);
          if (e instanceof UploadAbortedError) {
            ctrl.abort();
            drop();
            toast.message(`${label} 업로드를 취소했습니다.`);
            return;
          }
          throw e;
        }
        controllers.current.delete(ctrl);
        const ok = results.filter(Boolean);
        const e = editorRef.current;
        if (!e || e.isDestroyed) return;
        if (ok.length) {
          const pos = findPlaceholder(e.state, id);
          e.view.dispatch(removePlaceholder(e.state.tr, id));
          insert(ok, pos ?? e.state.selection.to);
        }
        if (errors.length) {
          if (ok.length) {
            toast.error(errors.join('\n'));
          } else {
            ui.failed(errors.join(' / '));
          }
        }
      };
      void attempt();
    },
    [editorRef, pageId, slot],
  );

  const insertNodes = useCallback((nodes: Record<string, unknown>[], pos: number) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !nodes.length) return;
    const at = blockInsertPos(ed.state, pos);
    try {
      const pm = nodes.map((n) => ed.schema.nodeFromJSON(n));
      ed.view.dispatch(ed.state.tr.insert(at, pm).scrollIntoView());
    } catch {
      ed.chain().focus().insertContent(nodes).run();
    }
  }, [editorRef]);

  /** 파일 목록 처리 (pos 미지정 시 현재 커서) */
  const handleFiles = useCallback(
    (list: File[], opts: { pos?: number; mode?: Mode; forceGallery?: boolean; galleryPos?: number } = {}) => {
      const ed = editorRef.current;
      if (!ed || !list.length) return;
      const mode = opts.mode ?? 'auto';
      const files: File[] = [];
      for (const f of list) {
        if (!guessMime(f.name, f.type)) toast.error(`${f.name}: 지원하지 않는 파일 형식입니다.`);
        else files.push(f);
      }
      if (!files.length) return;
      const at = blockInsertPos(ed.state, opts.pos ?? ed.state.selection.to);

      // 갤러리에 이미지 추가
      if (mode === 'gallery-append' && typeof opts.galleryPos === 'number') {
        const images = files.filter((f) => mediaKind(guessMime(f.name, f.type)) === 'image');
        if (!images.length) return;
        run(images, opts.galleryPos, (results, at) => {
          const e = editorRef.current;
          if (!e) return;
          // 갤러리 노드는 자리 표시(문서 변경에 따라 이동) 바로 뒤에 있다
          let galleryPos: number | null = null;
          e.state.doc.nodesBetween(Math.max(0, at - 2), Math.min(e.state.doc.content.size, at + 2), (n, p) => {
            if (galleryPos === null && n.type.name === 'imageGallery') galleryPos = p;
            return galleryPos === null;
          });
          const node = galleryPos !== null ? e.state.doc.nodeAt(galleryPos) : null;
          const add = results.map((r) => ({ fileId: r.id, name: r.originalName }));
          if (node && galleryPos !== null) e.view.dispatch(e.state.tr.setNodeMarkup(galleryPos, undefined, { ...node.attrs, images: [...cleanImages(node.attrs.images), ...add] }));
          else insertNodes([{ type: 'imageGallery', attrs: { images: add, columns: 3 } }], e.state.selection.to);
        }, `이미지 ${images.length}장`);
        return;
      }

      const images = mode === 'auto' ? files.filter((f) => mediaKind(guessMime(f.name, f.type)) === 'image') : [];
      const others = files.filter((f) => !images.includes(f));
      // 이미지 2장 이상(또는 갤러리 선택)은 갤러리 한 블록으로
      if (images.length >= 2 || (opts.forceGallery && images.length >= 1)) {
        run(images, at, (results, pos) => {
          if (results.length === 1) insertNodes([nodeForFile(results[0], 'auto')], pos);
          else insertNodes([{ type: 'imageGallery', attrs: { images: results.map((r) => ({ fileId: r.id, name: r.originalName })), columns: Math.min(3, results.length) } }], pos);
        }, `이미지 ${images.length}장`);
      } else {
        others.unshift(...images);
      }
      for (const f of others) {
        run([f], at, (results, pos) => insertNodes([nodeForFile(results[0], mode === 'file' ? 'file' : 'auto')], pos), f.name);
      }
    },
    [editorRef, insertNodes, run],
  );

  /** 파일 선택 창 열기 (슬래시 메뉴·도구 막대) */
  const pick = useCallback((kind: MediaPickKind, extra: { galleryPos?: number } = {}) => {
    const input = inputRef.current;
    if (!input) return;
    input.removeAttribute('capture');
    input.multiple = kind !== 'camera';
    input.accept = kind === 'image' || kind === 'gallery' || kind === 'camera' ? ACCEPT.image : kind === 'video' ? ACCEPT.video : kind === 'audio' ? ACCEPT.audio : kind === 'pdf' ? ACCEPT.pdf : ACCEPT.any;
    if (kind === 'camera') input.setAttribute('capture', 'environment');
    pickRef.current = extra.galleryPos !== undefined ? { mode: 'gallery-append', galleryPos: extra.galleryPos } : { mode: kind === 'file' ? 'file' : 'auto', forceGallery: kind === 'gallery' };
    input.click();
  }, []);

  // 갤러리 "이미지 추가" 버튼
  useEffect(() => {
    const ed = editorRef.current;
    const dom = ed && !ed.isDestroyed ? ed.view.dom : null;
    if (!dom) return;
    const onAdd = (e: Event) => pick('gallery', { galleryPos: (e as CustomEvent<{ pos: number }>).detail.pos });
    dom.addEventListener(GALLERY_ADD_EVENT, onAdd);
    return () => dom.removeEventListener(GALLERY_ADD_EVENT, onAdd);
  });

  const input = (
    <input
      ref={inputRef}
      type="file"
      hidden
      data-testid="media-file-input"
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        const p = pickRef.current;
        handleFiles(files, { mode: p.mode, forceGallery: p.forceGallery, galleryPos: p.galleryPos });
      }}
    />
  );

  return { handleFiles, pick, input };
}
