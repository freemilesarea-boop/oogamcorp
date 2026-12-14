import * as Y from 'yjs';
import { extractText, sanitizeDoc } from '../../common/utils/tiptap';
import { collectRefs } from './page-effects.service';
import { applyJsonToDoc, jsonToYdoc, replaceYContent, ydocToJson } from './ydoc';

const PAGE = '4f1c2a8e-1b2c-4d5e-8f90-123456789abc';

/** 13단계 편집기 고도화 블록이 모두 들어간 문서 */
const rich = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1, blockColor: 'blue', blockId: 'abc12345' }, content: [{ type: 'text', text: '제목' }] },
    { type: 'tableOfContents', attrs: { blockId: null } },
    {
      type: 'paragraph',
      attrs: { blockColor: 'yellow_background' },
      content: [
        { type: 'text', text: '빨강 ', marks: [{ type: 'textColor', attrs: { color: 'red' } }] },
        { type: 'text', text: '형광', marks: [{ type: 'bgColor', attrs: { color: 'green' } }, { type: 'underline' }] },
        { type: 'text', text: ' 수식 ' },
        { type: 'mathInline', attrs: { latex: 'a^2+b^2' } },
      ],
    },
    {
      type: 'columns',
      content: [
        { type: 'column', attrs: { width: 30 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '왼쪽' }] }] },
        { type: 'column', attrs: { width: 70 }, content: [{ type: 'codeBlock', attrs: { language: 'typescript' }, content: [{ type: 'text', text: 'const x = 1;' }] }] },
      ],
    },
    { type: 'mathBlock', attrs: { latex: '\\int_0^1 x\\,dx' } },
    { type: 'bookmark', attrs: { url: 'https://example.com/a', title: '예시 페이지', description: '설명', image: 'https://example.com/a.png', siteName: 'Example' } },
    { type: 'embed', attrs: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } },
    { type: 'pageLink', attrs: { pageId: PAGE, title: '연결 문서', icon: '📘' } },
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: [120], background: 'purple' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '머리' }] }] }] },
      ],
    },
  ],
};

/** y-prosemirror 변환은 기본값(null) 속성을 빠뜨릴 수 있으므로 null 속성은 비교에서 제외 */
function normalize(n: unknown): unknown {
  if (Array.isArray(n)) return n.map(normalize);
  if (!n || typeof n !== 'object') return n;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
    if (k === 'attrs' && v && typeof v === 'object') {
      const attrs = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== undefined));
      if (Object.keys(attrs).length) out.attrs = normalize(attrs);
    } else out[k] = normalize(v);
  }
  return out;
}

describe('편집기 고도화 블록: 서버 Yjs ↔ JSON 왕복', () => {
  it('새 노드·마크·속성이 JSON → Yjs → JSON 에서 보존된다', () => {
    const back = ydocToJson(jsonToYdoc(rich));
    expect(normalize(back)).toEqual(normalize(rich));
  });

  it('Yjs → JSON → Yjs → JSON 도 같다 (스냅샷·버전 복원 경로)', () => {
    const first = ydocToJson(jsonToYdoc(rich));
    const state = replaceYContent(null, first);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    expect(normalize(ydocToJson(doc))).toEqual(normalize(rich));
    // 기존 상태 위에 교체 (협업 중 REST 저장·복원)
    const replaced = replaceYContent(state, { type: 'doc', content: [rich.content[4]] });
    const d2 = new Y.Doc();
    Y.applyUpdate(d2, replaced);
    expect(normalize(ydocToJson(d2))).toEqual(normalize({ type: 'doc', content: [rich.content[4]] }));
  });

  it('알 수 없는 노드·이상한 속성이 있어도 서버가 죽지 않는다', () => {
    const weird = {
      type: 'doc',
      content: [
        { type: 'futureBlock', attrs: { nested: { a: [1, 2, { b: 'c' }] }, n: 3, flag: true, nothing: null }, content: [{ type: 'unknownInline', attrs: { x: 1 } }, { type: 'text', text: 'ok', marks: [{ type: 'weirdMark', attrs: { deep: { y: [1] } } }] }] },
        { type: 'text', text: '최상위 텍스트' },
        { content: [] },
        null,
        42,
        { type: 'paragraph', content: 'not-an-array' },
        { type: 'mathBlock', attrs: 'not-an-object' },
      ],
    };
    const doc = jsonToYdoc(weird);
    const json = ydocToJson(doc);
    expect(json.type).toBe('doc');
    expect(JSON.stringify(json)).toContain('futureBlock');
    expect(() => sanitizeDoc(weird)).not.toThrow();
    expect(() => extractText(weird)).not.toThrow();
    expect(() => collectRefs(weird)).not.toThrow();
    const live = new Y.Doc();
    expect(() => applyJsonToDoc(live, weird)).not.toThrow();
  });
});

describe('편집기 고도화 블록: 정화·검색 텍스트·백링크', () => {
  it('허용되지 않은 색·id·주소는 지운다', () => {
    const dirty = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { blockColor: 'red; background:url(x)', blockId: '"><script>' }, content: [{ type: 'text', text: 't', marks: [{ type: 'textColor', attrs: { color: 'expression(alert(1))' } }, { type: 'bgColor', attrs: { color: 'blue' } }] }] },
        { type: 'embed', attrs: { url: 'javascript:alert(1)' } },
        { type: 'bookmark', attrs: { url: 'data:text/html,x', image: 'http://insecure/a.png' } },
        { type: 'pageLink', attrs: { pageId: '../../etc' } },
        { type: 'columns', content: [{ type: 'column', attrs: { width: 'calc(1)' } }, { type: 'column', attrs: { width: 60 } }] },
        { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { background: 'url(x)' } }] }] },
      ],
    };
    const clean = sanitizeDoc(dirty) as typeof dirty;
    type N = { attrs: Record<string, unknown>; content: N[]; marks?: unknown[] };
    const [p, embed, bm, link, cols, table] = clean.content as unknown as N[];
    expect(p.attrs).toEqual({ blockColor: null, blockId: null });
    expect(p.content[0].marks).toEqual([{ type: 'textColor', attrs: { color: null } }, { type: 'bgColor', attrs: { color: 'blue' } }]);
    expect(embed.attrs.url).toBeNull();
    expect(bm.attrs).toEqual({ url: null, image: null });
    expect(link.attrs.pageId).toBeNull();
    expect(cols.content.map((c) => c.attrs.width)).toEqual([null, 60]);
    expect(table.content[0].content[0].attrs.background).toBeNull();
    // 정상 값은 유지
    expect(sanitizeDoc(rich)).toEqual(rich);
  });

  it('수식·북마크·링크 페이지 속성도 검색 텍스트에 들어간다', () => {
    const text = extractText(rich);
    for (const s of ['제목', '빨강', 'a^2+b^2', '왼쪽', 'const x = 1;', '\\int_0^1', '예시 페이지', 'https://example.com/a', '연결 문서', '머리']) expect(text).toContain(s);
  });

  it('링크 페이지 블록은 백링크로 센다', () => {
    expect(collectRefs(rich).pages).toEqual([PAGE]);
  });
});
