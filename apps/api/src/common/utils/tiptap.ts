/** 내용이 없는 원자 노드에서 검색 텍스트로 쓸 속성 */
const ATOM_TEXT_ATTRS: Record<string, string[]> = {
  mathBlock: ['latex'],
  mathInline: ['latex'],
  bookmark: ['title', 'description', 'url'],
  embed: ['url'],
  pageLink: ['title'],
  fileAttachment: ['name'],
  buttonBlock: ['label'],
};

/** Tiptap(ProseMirror) JSON 에서 검색용 평문을 추출한다 */
export function extractText(node: unknown, max = 100_000): string {
  const out: string[] = [];
  let len = 0;
  const walk = (n: unknown) => {
    if (len > max || !n || typeof n !== 'object') return;
    const obj = n as { type?: string; text?: string; content?: unknown[]; attrs?: Record<string, unknown> };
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
    // 내용 없는 블록(수식·북마크·링크 페이지 등)의 속성 텍스트도 검색되게
    const attrKeys = obj.type ? ATOM_TEXT_ATTRS[obj.type] : undefined;
    if (attrKeys && obj.attrs) {
      const parts = attrKeys.map((k) => obj.attrs![k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      if (parts.length) {
        const t = parts.join(' ').slice(0, 2000);
        out.push(obj.type === 'mathInline' ? t : `${t}\n`);
        len += t.length + 1;
      }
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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 편집기 팔레트 색 이름 (화면에서 CSS 변수로 변환) */
const DOC_COLORS = new Set(['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']);
const isBlockColor = (v: unknown) => typeof v === 'string' && (DOC_COLORS.has(v) || (v.endsWith('_background') && DOC_COLORS.has(v.slice(0, -11))));

/** 속성별 허용 값 검사 (통과 못 하면 null) */
function cleanAttrs(type: unknown, attrs: Record<string, unknown>, isMark: boolean): Record<string, unknown> {
  for (const key of ['href', 'src', 'url']) {
    const v = attrs[key];
    if (typeof v === 'string' && !ALLOWED_LINK.test(v.trim())) attrs[key] = null;
  }
  if ('blockColor' in attrs && attrs.blockColor !== null && !isBlockColor(attrs.blockColor)) attrs.blockColor = null;
  if ('blockId' in attrs && attrs.blockId !== null && !(typeof attrs.blockId === 'string' && /^[a-z0-9]{6,16}$/.test(attrs.blockId))) attrs.blockId = null;
  if ('background' in attrs && attrs.background !== null && !(typeof attrs.background === 'string' && DOC_COLORS.has(attrs.background))) attrs.background = null;
  if (isMark && (type === 'textColor' || type === 'bgColor') && !(typeof attrs.color === 'string' && DOC_COLORS.has(attrs.color))) attrs.color = null;
  if (type === 'bookmark' && typeof attrs.image === 'string' && !/^https:\/\//i.test(attrs.image.trim())) attrs.image = null;
  if (type === 'embed' && typeof attrs.url === 'string' && !/^https?:\/\//i.test(attrs.url.trim())) attrs.url = null;
  if (type === 'pageLink' && attrs.pageId !== null && !(typeof attrs.pageId === 'string' && UUID_RE.test(attrs.pageId))) attrs.pageId = null;
  if (type === 'column' && attrs.width !== null && attrs.width !== undefined) {
    const w = Number(attrs.width);
    attrs.width = Number.isFinite(w) && w > 0 && w <= 100 ? w : null;
  }
  return attrs;
}

/**
 * 저장 전 문서 JSON 정화: 허용되지 않은 링크 프로토콜(javascript: 등) 제거,
 * 편집기 고도화 블록 속성(색 이름·블록 id·페이지 id·열 너비·임베드/북마크 주소) 허용 값 검사.
 * 렌더링은 ProseMirror 스키마 기반이라 임의 HTML 은 실행되지 않지만 심층 방어로 처리한다.
 */
export function sanitizeDoc<T>(doc: T): T {
  const walkMark = (m: unknown): unknown => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return m;
    const obj = { ...(m as Record<string, unknown>) };
    if (obj.attrs && typeof obj.attrs === 'object' && !Array.isArray(obj.attrs)) obj.attrs = cleanAttrs(obj.type, { ...(obj.attrs as Record<string, unknown>) }, true);
    return obj;
  };
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const obj = { ...(n as Record<string, unknown>) };
    if (obj.attrs && typeof obj.attrs === 'object' && !Array.isArray(obj.attrs)) obj.attrs = cleanAttrs(obj.type, { ...(obj.attrs as Record<string, unknown>) }, false);
    if (Array.isArray(obj.marks)) obj.marks = obj.marks.map(walkMark);
    if (Array.isArray(obj.content)) obj.content = walk(obj.content);
    return obj;
  };
  return walk(doc) as T;
}
