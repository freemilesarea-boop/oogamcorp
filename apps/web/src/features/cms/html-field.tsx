'use client';
import { CMS_HTML_MAX_CHARS } from '@oogam/shared';
import { FileCode2, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';

/** HTML 문서의 <title> (첨부 후 이름 표시용) */
export function htmlTitle(html: string): string {
  const m = html.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
  return m ? m[1].trim() : '';
}

/** 첨부 파일 검사: .html/.htm, 크기 한도 */
export function checkHtmlFile(name: string, text: string): string | null {
  if (!/\.html?$/i.test(name)) return 'HTML 파일(.html, .htm)만 첨부할 수 있습니다.';
  if (text.length > CMS_HTML_MAX_CHARS) return `HTML 파일이 너무 큽니다. ${Math.round(CMS_HTML_MAX_CHARS / 1000)}KB(약 ${CMS_HTML_MAX_CHARS.toLocaleString()}자) 이하로 줄여 주세요. 큰 이미지는 파일 안에 넣지 말고 https 주소로 연결하세요.`;
  if (!text.trim()) return '빈 파일입니다.';
  return null;
}

/** 직접 만든 화면(HTML): 파일 첨부 + 코드 직접 수정 */
export function HtmlField({ id, label, hint, value, onChange, disabled }: { id: string; label: string; hint?: string; value: string; onChange: (v: string | undefined) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [fileName, setFileName] = useState('');

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const err = checkHtmlFile(file.name, text);
    setError(err);
    if (err) return;
    setFileName(file.name);
    onChange(text);
  };

  const size = value.length;
  const name = fileName || htmlTitle(value);
  return (
    <div className="space-y-2" data-testid="html-field">
      <div className="text-[13px] font-medium">{label}</div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input} id={id} type="file" accept=".html,.htm,text/html" className="sr-only" disabled={disabled} aria-label="HTML 파일 첨부"
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }}
        />
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => input.current?.click()}>
          <Upload /> {value ? 'HTML 파일 바꾸기' : 'HTML 파일 첨부'}
        </Button>
        {value && (
          <>
            <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-1 text-xs" data-testid="html-file-info">
              <FileCode2 className="size-3.5" /> {name || 'HTML'} · {(size / 1000).toFixed(1)}KB
            </span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowCode((v) => !v)} aria-expanded={showCode}>
              {showCode ? '코드 닫기' : '코드 직접 수정'}
            </Button>
            {!disabled && (
              <Button type="button" size="sm" variant="ghost" aria-label="HTML 지우기" onClick={() => { setFileName(''); onChange(undefined); }}>
                <Trash2 />
              </Button>
            )}
          </>
        )}
        {!value && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowCode((v) => !v)} aria-expanded={showCode}>
            코드 붙여넣기
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {showCode && (
        <Textarea
          aria-label="HTML 코드" rows={14} spellCheck={false} disabled={disabled} maxLength={CMS_HTML_MAX_CHARS}
          className="font-mono text-xs" placeholder="<!doctype html>…" value={value}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      )}
      <p className="text-xs text-muted-foreground">
        첨부한 화면은 사이트와 분리된 안전한 영역에서 그대로 실행됩니다(애니메이션·스크립트 가능). 버튼 링크로 사이트 다른 페이지로 보내려면 <code>target=&quot;_top&quot;</code>을 넣어 주세요.
      </p>
    </div>
  );
}
