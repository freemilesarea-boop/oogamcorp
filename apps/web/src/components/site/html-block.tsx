'use client';

import { CMS_HTML_FRAME_PATH } from '@oogam/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fillHtmlSlots, type HtmlSlots } from './html-slots';
import { deadLinkScript } from './live-links-core';
import { useLivePaths } from './live-links';
import { createInquirySender, FRAME_FORM, FRAME_FORM_RESULT } from './html-form-bridge';
import { FRAME_ALLOW, FRAME_HEIGHT, FRAME_HTML, FRAME_READY, FRAME_SANDBOX, frameHeight } from './html-frame';

/** 내용이 바뀌면 프레임을 새로 띄우기 위한 짧은 지문 */
function fingerprint(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length}-${(h >>> 0).toString(36)}`;
}

function useMobile(): boolean {
  const [m, setM] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(max-width: 767px)');
    const on = () => setM(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return m;
}

/** 큰 HTML 파일(스토리지 주소) 내용 — 같은 주소는 한 번만 받는다 */
const fileCache = new Map<string, Promise<string>>();
export function loadHtmlFile(url: string): Promise<string> {
  let p = fileCache.get(url);
  if (!p) {
    p = fetch(url, { credentials: 'omit' }).then((r) => {
      if (!r.ok) throw new Error(`HTML 파일을 불러오지 못했습니다 (${r.status})`);
      return r.text();
    });
    p.catch(() => fileCache.delete(url));
    fileCache.set(url, p);
  }
  return p;
}

/**
 * 직접 만든 화면(HTML) — 격리 프레임에 HTML 을 넘겨 그대로 실행한다.
 * 편집 중 미리보기에서는 입력이 멈춘 뒤(0.6초) 다시 그린다.
 */
export function HtmlBlock({ html: inline, htmlUrl, title, heightMode, height, mobileHeight, slots }: { html: string; htmlUrl?: string; title?: string; heightMode?: string; height?: number; mobileHeight?: number; slots?: HtmlSlots }) {
  const [file, setFile] = useState<{ url: string; text: string } | null>(null);
  useEffect(() => {
    if (!htmlUrl) return;
    let alive = true;
    loadHtmlFile(htmlUrl).then((text) => { if (alive) setFile({ url: htmlUrl, text }); }, () => undefined);
    return () => { alive = false; };
  }, [htmlUrl]);
  const raw = htmlUrl ? (file?.url === htmlUrl ? file.text : '') : inline;
  const live = useLivePaths();
  // 없는 상세 페이지로 가는 링크는 누를 수 없게 (공개 사이트에서만 — 목록을 알 때)
  const html = useMemo(() => {
    const filled = fillHtmlSlots(raw, slots);
    return filled && live ? filled + deadLinkScript(live) : filled;
  }, [raw, slots, live]);
  const [shown, setShown] = useState(html);
  useEffect(() => {
    if (html === shown) return;
    // 파일로 받은 내용은 바로, 직접 입력하는 코드는 입력이 멈춘 뒤 다시 그린다
    const t = setTimeout(() => setShown(html), htmlUrl ? 0 : 600);
    return () => clearTimeout(t);
  }, [html, shown, htmlUrl]);

  const ref = useRef<HTMLIFrameElement>(null);
  // HTML 안 문의 양식 → 공개 문의 접수
  const [sender] = useState(createInquirySender);
  const [reported, setReported] = useState(0);
  const mobile = useMobile();
  const key = useMemo(() => fingerprint(shown), [shown]);
  // 서버에서 그린 화면에서는 프레임이 먼저 준비되어 신호를 놓칠 수 있으므로, 화면 스크립트가 준비된 뒤에 프레임을 만든다
  const [mounted, setMounted] = useState(false);
  const [preview, setPreview] = useState(false);
  useEffect(() => { setMounted(true); setPreview(window.location.pathname.startsWith('/admin')); }, []);

  useEffect(() => {
    setReported(0);
    const onMsg = (e: MessageEvent) => {
      const win = ref.current?.contentWindow;
      if (!win || e.source !== win || !e.data || typeof e.data !== 'object') return;
      const d = e.data as { type?: unknown; h?: unknown; id?: unknown; fields?: unknown };
      if (d.type === FRAME_READY) {
        win.postMessage({ type: FRAME_HTML, html: shown }, '*');
        if (/<form[\s>]/i.test(shown)) sender.prepare();
      } else if (d.type === FRAME_FORM && typeof d.id === 'number' && d.fields && typeof d.fields === 'object') {
        const fields = Object.fromEntries(Object.entries(d.fields as Record<string, unknown>).filter(([, v]) => typeof v === 'string').slice(0, 50)) as Record<string, string>;
        void sender.send(fields).then((r) => win.postMessage({ type: FRAME_FORM_RESULT, id: d.id, ...r }, '*'));
      }
      if (d.type === FRAME_HEIGHT && typeof d.h === 'number' && Number.isFinite(d.h)) setReported(d.h);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [shown, sender]);

  const style0 = { height: frameHeight(heightMode, { reported: 0, height, mobileHeight, mobile }) };
  if (htmlUrl && !shown) return <div aria-hidden className="w-full" style={style0} />;
  if (!shown.trim()) return null;
  const style = { height: frameHeight(heightMode, { reported, height, mobileHeight, mobile }) };
  if (!mounted) return <div aria-hidden className="w-full" style={style} />;
  return (
    <iframe
      key={key}
      ref={ref}
      src={preview ? `${CMS_HTML_FRAME_PATH}?preview=1` : CMS_HTML_FRAME_PATH}
      title={title || '직접 만든 화면'}
      sandbox={FRAME_SANDBOX}
      allow={FRAME_ALLOW}
      referrerPolicy="no-referrer"
      loading="lazy"
      data-html-block
      className="block w-full border-0 bg-transparent"
      style={style}
    />
  );
}
