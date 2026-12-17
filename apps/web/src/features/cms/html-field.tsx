'use client';
import { CMS_HTML_FILE_MAX_BYTES, CMS_HTML_MAX_CHARS } from '@oogam/shared';
import { apiPost, csrfToken } from '@/lib/api';
import { FileCode2, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';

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
            {!isFile && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowCode((v) => !v)} aria-expanded={showCode}>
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
      {showCode && !isFile && (
        <Textarea
          aria-label="HTML 코드" rows={14} spellCheck={false} disabled={disabled} maxLength={CMS_HTML_MAX_CHARS}
          className="font-mono text-xs" placeholder="<!doctype html>…" value={inline}
          onChange={(e) => onChange({ html: e.target.value || undefined })}
        />
      )}
      <p className="text-xs text-muted-foreground">
        첨부한 화면은 사이트와 분리된 안전한 영역에서 그대로 실행됩니다(애니메이션·스크립트 가능). 버튼 링크로 사이트 다른 페이지로 보내려면 <code>target=&quot;_top&quot;</code>을 넣어 주세요.
      </p>
    </div>
  );
}
