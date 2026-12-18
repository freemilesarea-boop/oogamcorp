'use client';
import { CMS_HTML_FILE_MAX_BYTES, CMS_HTML_MAX_CHARS } from '@oogam/shared';
import { apiPost, csrfToken } from '@/lib/api';
import { FileCode2, PencilLine, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { applyHtmlTextEdits, checkHtmlLink, extractHtmlTexts, type HtmlTextEdit } from './html-content';

/** HTML 문서의 <title> (첨부 후 이름 표시용) */
export function htmlTitle(html: string): string {
  const m = html.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
  return m ? m[1].trim() : '';
}

/** 첨부 파일 검사: .html/.htm, 크기 한도(10,000,000바이트) */
export function checkHtmlFile(name: string, bytes: number): string | null {
  if (!/\.html?$/i.test(name)) return 'HTML 파일(.html, .htm)만 첨부할 수 있습니다.';
  if (bytes > CMS_HTML_FILE_MAX_BYTES) return `HTML 파일이 너무 큽니다. ${formatBytes(CMS_HTML_FILE_MAX_BYTES)}(${CMS_HTML_FILE_MAX_BYTES.toLocaleString()}바이트) 이하만 올릴 수 있습니다. (이 파일: ${bytes.toLocaleString()}바이트)`;
  if (bytes === 0) return '빈 파일입니다.';
  return null;
}

export function formatBytes(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}MB`;
  return `${(n / 1000).toFixed(1)}KB`;
}

/** 블록에 저장되는 HTML 관련 값 (작은 파일은 html 에 직접, 큰 파일은 htmlUrl 로) */
export interface HtmlValue {
  html?: string;
  htmlUrl?: string;
  htmlName?: string;
  htmlBytes?: number;
}

interface HtmlUploadTarget { key: string; method: 'PUT' | 'POST'; url: string; headers: Record<string, string>; publicUrl: string }

/** 큰 HTML 파일을 스토리지로 바로 올린다 (사이트 서버의 요청 크기 한도를 거치지 않음) */
export async function uploadHtmlFile(file: File, onProgress?: (ratio: number) => void): Promise<{ url: string; size: number }> {
  const t = await apiPost<HtmlUploadTarget>('/cms/media/html-upload', { size: file.size });
  const sameOrigin = t.url.startsWith('/');
  const headers: Record<string, string> = { ...t.headers };
  if (sameOrigin) {
    const c = csrfToken();
    if (c) headers['X-CSRF-Token'] = c;
  }
  await new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(t.method, sameOrigin ? `/api/v1${t.url.replace(/^\/api\/v1/, '')}` : t.url);
    x.withCredentials = sameOrigin;
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(x.status === 413 ? 'HTML 파일이 저장소 크기 한도를 넘었습니다.' : `HTML 파일 업로드 실패 (${x.status})`)));
    x.onerror = () => reject(new Error('네트워크 오류로 업로드가 중단되었습니다. 다시 시도해 주세요.'));
    x.send(new Blob([file], { type: 'text/plain' }));
  });
  return apiPost<{ url: string; size: number }>('/cms/media/html-complete', { key: t.key, name: file.name.slice(0, 200) });
}

/** 직접 만든 화면(HTML): 파일 첨부(최대 10MB) + 작은 파일은 코드 직접 수정 */
export function HtmlField({ id, label, hint, value, onChange, disabled }: { id: string; label: string; hint?: string; value: HtmlValue; onChange: (v: HtmlValue) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [showTexts, setShowTexts] = useState(false);
  const [fileName, setFileName] = useState('');
  const [progress, setProgress] = useState<number | null>(null);

  const inline = value.html ?? '';
  const isFile = !!value.htmlUrl;
  const has = isFile || !!inline;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const err = checkHtmlFile(file.name, file.size);
    setError(err);
    if (err) return;
    const text = file.size <= CMS_HTML_MAX_CHARS ? await file.text() : null;
    if (text !== null && text.length <= CMS_HTML_MAX_CHARS) {
      if (!text.trim()) return setError('빈 파일입니다.');
      setFileName(file.name);
      onChange({ html: text, htmlUrl: undefined, htmlName: undefined, htmlBytes: undefined });
      return;
    }
    // 큰 파일: 저장소에 올리고 주소만 블록에 저장
    setProgress(0);
    try {
      const r = await uploadHtmlFile(file, setProgress);
      setFileName(file.name);
      setShowCode(false);
      onChange({ html: undefined, htmlUrl: r.url, htmlName: file.name.slice(0, 200), htmlBytes: r.size });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'HTML 파일을 올리지 못했습니다.');
    } finally {
      setProgress(null);
    }
  };

  const name = isFile ? value.htmlName || fileName : fileName || htmlTitle(inline);
  const bytes = isFile ? value.htmlBytes ?? 0 : new Blob([inline]).size;
  const busy = progress !== null;
  return (
    <div className="space-y-2" data-testid="html-field">
      <div className="text-[13px] font-medium">{label}</div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input} id={id} type="file" accept=".html,.htm,text/html" className="sr-only" disabled={disabled || busy} aria-label="HTML 파일 첨부"
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }}
        />
        <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={() => input.current?.click()}>
          <Upload /> {has ? 'HTML 파일 바꾸기' : 'HTML 파일 첨부'}
        </Button>
        {busy && <span className="text-xs text-muted-foreground" role="status" data-testid="html-upload-progress">올리는 중… {Math.round((progress ?? 0) * 100)}%</span>}
        {has && !busy && (
          <>
            <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-1 text-xs" data-testid="html-file-info">
              <FileCode2 className="size-3.5" /> {name || 'HTML'} · {formatBytes(bytes)}
            </span>
            {!isFile && !disabled && (
              <Button type="button" size="sm" variant="outline" onClick={() => { setShowTexts((v) => !v); setShowCode(false); }} aria-expanded={showTexts}>
                <PencilLine /> {showTexts ? '글자·링크 닫기' : '글자·링크 수정'}
              </Button>
            )}
            {!isFile && (
              <Button type="button" size="sm" variant="ghost" onClick={() => { setShowCode((v) => !v); setShowTexts(false); }} aria-expanded={showCode}>
                {showCode ? '코드 닫기' : '코드 직접 수정'}
              </Button>
            )}
            {!disabled && (
              <Button type="button" size="sm" variant="ghost" aria-label="HTML 지우기" onClick={() => { setFileName(''); onChange({ html: undefined, htmlUrl: undefined, htmlName: undefined, htmlBytes: undefined }); }}>
                <Trash2 />
              </Button>
            )}
          </>
        )}
        {!has && !busy && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowCode((v) => !v)} aria-expanded={showCode}>
            코드 붙여넣기
          </Button>
        )}
      </div>
      {isFile && <p className="text-xs text-muted-foreground">큰 파일(200KB 초과)은 저장소에 그대로 올라가며, 고치려면 수정한 파일을 다시 첨부해 주세요.</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {showTexts && !isFile && inline && (
        <HtmlTextsEditor key={inline} html={inline} onApply={(html) => onChange({ html })} />
      )}
      {showCode && !isFile && (
        <Textarea
          aria-label="HTML 코드" rows={14} spellCheck={false} disabled={disabled} maxLength={CMS_HTML_MAX_CHARS}
          className="font-mono text-xs" placeholder="<!doctype html>…" value={inline}
          onChange={(e) => onChange({ html: e.target.value || undefined })}
        />
      )}
      <p className="text-xs text-muted-foreground">
        첨부한 화면은 사이트와 분리된 안전한 영역에서 그대로 실행됩니다(애니메이션·스크립트 가능). 글자나 버튼 링크는 ‘글자·링크 수정’에서 코드 없이 바꿀 수 있습니다.
      </p>
    </div>
  );
}

/** HTML 안 글자·링크를 목록으로 고친다 (적용을 누르면 HTML 에 반영) */
function HtmlTextsEditor({ html, onApply }: { html: string; onApply: (html: string) => void }) {
  const items = useMemo(() => extractHtmlTexts(html), [html]);
  const [edits, setEdits] = useState<Record<number, HtmlTextEdit>>({});
  const [q, setQ] = useState('');
  const set = (index: number, patch: Partial<HtmlTextEdit>) => setEdits((e) => ({ ...e, [index]: { ...e[index], index, ...patch } }));
  const changed = Object.values(edits).filter((e) => {
    const it = items[e.index];
    return it && ((e.text !== undefined && e.text !== it.text) || (e.href !== undefined && e.href.trim() !== it.href));
  });
  const bad = changed.some((e) => e.href !== undefined && checkHtmlLink(e.href));
  const query = q.trim().toLowerCase();
  const shown = query ? items.filter((i) => i.text.toLowerCase().includes(query)) : items;

  if (!items.length) return <p className="text-xs text-muted-foreground">고칠 수 있는 글자가 없습니다.</p>;
  return (
    <div className="space-y-3 rounded-md border border-border p-3" data-testid="html-texts-editor">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-xs text-muted-foreground">화면에 보이는 글자 {items.length}개입니다. 글자를 바꾸거나, 버튼·글자에 링크를 달 수 있습니다. 링크 예: <code>/contact</code>, <code>https://map.naver.com/…</code>, <code>mailto:ceo@oogam.co.kr</code></p>
        <Input aria-label="글자 찾기" placeholder="글자 찾기" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-40" />
      </div>
      <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
        {shown.map((it) => {
          const e = edits[it.index];
          const text = e?.text ?? it.text;
          const href = e?.href ?? it.href;
          const err = checkHtmlLink(href);
          return (
            <div key={it.index} className="grid gap-1.5 rounded border border-border/60 p-2 sm:grid-cols-[1fr_minmax(0,16rem)]">
              {text.length > 60 || text.includes('\n')
                ? <Textarea aria-label={`글자 ${it.index + 1}`} rows={3} value={text} onChange={(ev) => set(it.index, { text: ev.target.value })} className="text-sm" />
                : <Input aria-label={`글자 ${it.index + 1}`} value={text} onChange={(ev) => set(it.index, { text: ev.target.value })} className="h-8 text-sm" />}
              <div>
                <Input aria-label={`링크 ${it.index + 1}`} placeholder="링크 (선택)" value={href} onChange={(ev) => set(it.index, { href: ev.target.value })} className="h-8 text-xs" aria-invalid={!!err} />
                {err && <p className="mt-1 text-[11px] text-destructive">{err}</p>}
              </div>
            </div>
          );
        })}
        {!shown.length && <p className="text-xs text-muted-foreground">찾는 글자가 없습니다.</p>}
      </div>
      <div className="flex items-center justify-end gap-2">
        {changed.length > 0 && <span className="text-xs text-muted-foreground">{changed.length}곳 바뀜</span>}
        <Button type="button" size="sm" variant="ghost" disabled={!changed.length} onClick={() => setEdits({})}>되돌리기</Button>
        <Button type="button" size="sm" disabled={!changed.length || bad} onClick={() => onApply(applyHtmlTextEdits(html, changed))}>적용</Button>
      </div>
      <p className="text-[11px] text-muted-foreground">적용하면 미리보기에 바로 반영됩니다. 공개 사이트에는 초안 저장 → 게시 후 반영됩니다.</p>
    </div>
  );
}
