/** Tiptap(ProseMirror) JSON 에서 검색용 평문을 추출한다 */
export function extractText(node: unknown, max = 100_000): string {
  const out: string[] = [];
  let len = 0;
  const walk = (n: unknown) => {
    if (len > max || !n || typeof n !== 'object') return;
    const obj = n as { type?: string; text?: string; content?: unknown[]; attrs?: { label?: unknown; name?: unknown; caption?: unknown; alt?: unknown; images?: unknown } };
    if (obj.type === 'mention' && typeof obj.attrs?.label === 'string') {
      out.push(`@${obj.attrs.label}`);
      len += obj.attrs.label.length + 1;
    }
    // 13단계: 파일·미디어 블록의 파일 이름·캡션도 검색되도록
    const media = mediaText(obj);
    if (media) {
      out.push(media, '\n');
      len += media.length + 1;
    }
    if (typeof obj.text === 'string') {
      out.push(obj.text);
      len += obj.text.length;
    }
    if (Array.isArray(obj.content)) {
      for (const c of obj.content) walk(c);
      if (obj.type && obj.type !== 'text') out.push('\n');
    }
  };
  walk(node);
  return out.join('').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

/** 파일·미디어 블록(첨부 파일·이미지·갤러리·동영상·오디오·PDF)의 검색용 텍스트 */
const MEDIA_NODES = new Set(['fileAttachment', 'image', 'imageGallery', 'videoBlock', 'audioBlock', 'pdfBlock']);
function mediaText(obj: { type?: string; attrs?: Record<string, unknown> }): string {
  if (!obj.type || !MEDIA_NODES.has(obj.type) || !obj.attrs) return '';
  const parts: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) parts.push(v.trim().slice(0, 300));
  };
  push(obj.attrs.name);
  push(obj.attrs.caption);
  if (obj.type === 'image' && obj.attrs.alt !== obj.attrs.name) push(obj.attrs.alt);
  if (Array.isArray(obj.attrs.images)) for (const im of obj.attrs.images.slice(0, 50)) if (im && typeof im === 'object') push((im as { name?: unknown }).name);
  return [...new Set(parts)].join(' ');
}

const ALLOWED_LINK = /^(https?:|mailto:|tel:|\/|#)/i;

/**
 * 저장 전 문서 JSON 정화: 허용되지 않은 링크 프로토콜(javascript: 등) 제거.
 * 렌더링은 ProseMirror 스키마 기반이라 임의 HTML 은 실행되지 않지만 심층 방어로 처리한다.
 */
export function sanitizeDoc<T>(doc: T): T {
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const obj = { ...(n as Record<string, unknown>) };
    if (obj.attrs && typeof obj.attrs === 'object') {
      const attrs = { ...(obj.attrs as Record<string, unknown>) };
      for (const key of ['href', 'src']) {
        const v = attrs[key];
        if (typeof v === 'string' && !ALLOWED_LINK.test(v.trim())) attrs[key] = null;
      }
      obj.attrs = attrs;
    }
    if (Array.isArray(obj.marks)) obj.marks = walk(obj.marks);
    if (Array.isArray(obj.content)) obj.content = walk(obj.content);
    return obj;
  };
  return walk(doc) as T;
}
