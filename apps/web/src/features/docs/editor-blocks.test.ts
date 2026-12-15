import { getSchema } from '@tiptap/react';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { buildCsp } from '@/middleware';
import { buildExtensions } from './extensions';
import { blockUnitAt, duplicateBlock, moveBlock, turnInto } from './extensions/block-utils';
import { EMBED_FRAME_HOSTS, resolveEmbed } from './extensions/embed-providers';
import { docToMarkdown, looksLikeMarkdown, markdownToDoc, type JSONNode } from './extensions/markdown';
import { cleanPastedHtml } from './extensions/paste-markdown';
import { choseong, scoreItem, searchSlashItems } from './extensions/slash-search';

const schema = getSchema(buildExtensions());
const types = (n: JSONNode): string[] => (n.content ?? []).map((c) => c.type);

describe('마크다운 붙여넣기 변환', () => {
  const md = [
    '# 제목 하나',
    '',
    '본문 **굵게** *기울임* ~~취소~~ `코드` [링크](https://example.com) &amp; 끝',
    '',
    '- 글머리 1',
    '  - 중첩',
    '- 글머리 2',
    '',
    '1. 번호',
    '2. 번호2',
    '',
    '- [ ] 할 일',
    '- [x] 완료',
    '',
    '> 인용문',
    '',
    '```ts',
    'const a = 1;',
    '```',
    '',
    '---',
    '',
    '| 이름 | 값 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '$$',
    'E = mc^2',
    '$$',
    '',
    '![그림](https://example.com/a.png)',
    '',
    '#### 깊은 제목',
  ].join('\n');

  it('블록 구조와 마크를 변환하고 실제 스키마로 검증된다', () => {
    const doc = markdownToDoc(md);
    expect(types(doc)).toEqual([
      'heading', 'paragraph', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule', 'table', 'mathBlock', 'image', 'heading',
    ]);
    const para = doc.content![1];
    const marks = para.content!.flatMap((t) => (t.marks ?? []).map((m) => m.type));
    expect(marks).toEqual(expect.arrayContaining(['bold', 'italic', 'strike', 'code', 'link']));
    expect(para.content!.map((t) => t.text).join('')).toContain('& 끝');
    expect(doc.content![0].attrs).toEqual({ level: 1 });
    expect(doc.content![11].attrs).toEqual({ level: 3 }); // H4 → H3
    expect(doc.content![2].content![0].content!.map((c) => c.type)).toEqual(['paragraph', 'bulletList']);
    expect(doc.content![4].content!.map((i) => i.attrs?.checked)).toEqual([false, true]);
    expect(doc.content![6].attrs).toEqual({ language: 'typescript' });
    expect(doc.content![9].attrs).toEqual({ latex: 'E = mc^2' });
    // 실제 편집기 스키마로 만들 수 있어야 함
    expect(() => schema.nodeFromJSON(doc).check()).not.toThrow();
  });

  it('위험한 링크 프로토콜은 링크 마크를 붙이지 않는다', () => {
    const doc = markdownToDoc('[x](javascript:alert(1)) 그리고 **굵게**');
    const links = doc.content![0].content!.flatMap((t) => t.marks ?? []).filter((m) => m.type === 'link');
    expect(links).toHaveLength(0);
  });

  it('마크다운 판별: 블록 문법은 변환, 평범한 문장은 그대로', () => {
    expect(looksLikeMarkdown('# 제목\n본문')).toBe(true);
    expect(looksLikeMarkdown('- a\n- b')).toBe(true);
    expect(looksLikeMarkdown('```\ncode\n```')).toBe(true);
    expect(looksLikeMarkdown('그냥 평범한 문장입니다.\n두 번째 줄')).toBe(false);
    expect(looksLikeMarkdown('가격은 $5 입니다')).toBe(false);
  });

  it('블록 → 마크다운 복사는 다시 같은 구조로 돌아온다', () => {
    const doc = markdownToDoc(md);
    const back = markdownToDoc(docToMarkdown(doc));
    expect(types(back)).toEqual(types(doc).map((t, i) => (i === 11 ? 'heading' : t)));
  });

  it('Google Docs/노션 HTML 정리', () => {
    const g = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-abc"><p><span style="font-weight:700;">굵게</span><span style="font-style:italic;">기울</span></p></b>';
    const out = cleanPastedHtml(g);
    expect(out).not.toContain('docs-internal-guid');
    expect(out).toContain('<strong>굵게</strong>');
    expect(out).toContain('<em>기울</em>');
    expect(cleanPastedHtml('<aside>메모</aside>')).toBe('<div data-type="callout">메모</div>');
  });
});

describe('슬래시 메뉴 검색', () => {
  const items = [
    { key: 'text', title: '텍스트', keywords: ['text', 'paragraph', '본문'] },
    { key: 'h1', title: '제목 1', keywords: ['h1', 'heading', '제목'] },
    { key: 'code', title: '코드 블록', keywords: ['code', 'snippet', '코드'] },
    { key: 'table', title: '표', keywords: ['table', 'grid', '표', '테이블'] },
    { key: 'columns2', title: '2단', keywords: ['columns', 'layout', '단', '열'] },
    { key: 'math', title: '수식 블록', keywords: ['math', 'equation', 'latex', '수식'] },
  ];
  it('한글·영문 부분 일치', () => {
    expect(searchSlashItems(items, '코드')[0].key).toBe('code');
    expect(searchSlashItems(items, 'code')[0].key).toBe('code');
    expect(searchSlashItems(items, 'latex')[0].key).toBe('math');
    // 제목 앞부분 일치가 다른 항목의 키워드 일치보다 앞
    const withInline = [...items, { key: 'mathInline', title: '인라인 수식', keywords: ['inline', '수식'] }];
    expect(searchSlashItems(withInline, '수식')[0].key).toBe('math');
  });
  it('초성·입력 중 자모·영문 퍼지', () => {
    expect(choseong('제목')).toBe('ㅈㅁ');
    expect(searchSlashItems(items, 'ㅈㅁ')[0].key).toBe('h1');
    expect(searchSlashItems(items, '콛')[0].key).toBe('code'); // "코드" 입력 중
    expect(searchSlashItems(items, 'tbl')[0].key).toBe('table');
    expect(scoreItem(items[0], 'zzz')).toBe(0);
  });
  it('최근 사용 항목 우선', () => {
    expect(searchSlashItems(items, '', ['math', 'table']).map((i) => i.key).slice(0, 3)).toEqual(['math', 'table', 'text']);
    const withRecent = searchSlashItems(items, 'e', ['table']);
    expect(withRecent.findIndex((i) => i.key === 'table')).toBeLessThan(searchSlashItems(items, 'e').findIndex((i) => i.key === 'table') + 1);
  });
});

describe('임베드 허용 목록', () => {
  it('허용된 서비스만 임베드 주소로 변환', () => {
    expect(resolveEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42');
    expect(resolveEmbed('https://youtu.be/dQw4w9WgXcQ')?.provider).toBe('youtube');
    expect(resolveEmbed('https://vimeo.com/76979871')?.src).toBe('https://player.vimeo.com/video/76979871');
    expect(resolveEmbed('https://www.loom.com/share/0123456789abcdef0123456789abcdef')?.src).toBe('https://www.loom.com/embed/0123456789abcdef0123456789abcdef');
    expect(resolveEmbed('https://www.figma.com/design/AbCdEfGhIjKlMnOp/Name')?.src).toMatch(/^https:\/\/www\.figma\.com\/embed\?embed_host=oogam&url=/);
    expect(resolveEmbed('https://www.google.com/maps/place/Seoul+Station/@37.55,126.97,15z')?.src).toBe('https://www.google.com/maps?q=Seoul%20Station&output=embed');
    expect(resolveEmbed('<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>')?.provider).toBe('youtube');
  });
  it('그 밖의 주소·스킴은 거부', () => {
    expect(resolveEmbed('https://evil.example.com/embed/abc')).toBeNull();
    expect(resolveEmbed('javascript:alert(1)')).toBeNull();
    expect(resolveEmbed('https://www.google.com/search?q=x')).toBeNull();
    expect(resolveEmbed('https://www.youtube.com/watch?v=<script>')).toBeNull();
  });
  it('CSP frame-src 는 같은 출처(PDF 블록) + 임베드 호스트만 허용', () => {
    const csp = buildCsp('n', { dev: false });
    const frame = csp.split('; ').find((d) => d.startsWith('frame-src '))!;
    expect(frame.split(' ').slice(1).sort()).toEqual(["'self'", ...EMBED_FRAME_HOSTS].sort());
    for (const sample of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://vimeo.com/76979871', 'https://www.figma.com/file/AbCdEfGhIjKlMnOp/x', 'https://www.loom.com/share/0123456789abcdef0123', 'https://maps.google.com/?q=seoul']) {
      const r = resolveEmbed(sample);
      expect(r).not.toBeNull();
      expect(EMBED_FRAME_HOSTS).toContain(new URL(r!.src).origin);
    }
  });
});

describe('블록 이동·복제·전환', () => {
  const make = () =>
    EditorState.create({
      schema,
      doc: schema.nodeFromJSON({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'A' }] },
          { type: 'paragraph', attrs: { blockId: 'abc12345' }, content: [{ type: 'text', text: 'B' }] },
          { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'L1' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'L2' }] }] }] },
        ],
      }),
    });
  const texts = (s: EditorState) => s.doc.content.content.map((n) => n.textContent);

  it('위/아래로 이동', () => {
    const s = make();
    const unit = blockUnitAt(s.doc, 4)!; // 'B' 문단 안
    expect(unit.node.textContent).toBe('B');
    const tr = s.tr;
    expect(moveBlock(tr, unit, -1)).toBe(0);
    expect(texts(s.apply(tr))).toEqual(['B', 'A', 'L1L2']);
    const s2 = make();
    const tr2 = s2.tr;
    moveBlock(tr2, blockUnitAt(s2.doc, 1)!, 1);
    expect(texts(s2.apply(tr2))).toEqual(['B', 'A', 'L1L2']);
  });

  it('목록 항목은 같은 목록 안에서 이동', () => {
    const s = make();
    let l2 = 0;
    s.doc.descendants((n, p) => {
      if (n.isText && n.text === 'L2') l2 = p;
    });
    const unit = blockUnitAt(s.doc, l2)!;
    expect(unit.node.type.name).toBe('listItem');
    const tr = s.tr;
    moveBlock(tr, unit, -1);
    const list = s.apply(tr).doc.child(2);
    expect(list.content.content.map((i) => i.textContent)).toEqual(['L2', 'L1']);
  });

  it('복제 시 블록 링크 id 는 복사하지 않는다', () => {
    const s = make();
    const next = s.apply(duplicateBlock(s.tr, blockUnitAt(s.doc, 4)!));
    expect(texts(next)).toEqual(['A', 'B', 'B', 'L1L2']);
    expect(next.doc.child(1).attrs.blockId).toBe('abc12345');
    expect(next.doc.child(2).attrs.blockId).toBeNull();
  });

  it('전환: 문단 → 제목/목록/토글, 목록 항목 → 문단', () => {
    let s = make();
    s = s.apply(turnInto(s, blockUnitAt(s.doc, 1)!, 'h2')!);
    expect(s.doc.child(0).type.name).toBe('heading');
    expect(s.doc.child(0).attrs.level).toBe(2);
    s = s.apply(turnInto(s, blockUnitAt(s.doc, 1)!, 'toggle')!);
    expect(s.doc.child(0).type.name).toBe('toggle');
    expect(s.doc.child(0).firstChild!.textContent).toBe('A');
    let l1 = 0;
    s.doc.descendants((n, p) => {
      if (n.isText && n.text === 'L1') l1 = p;
    });
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, l1)));
    s = s.apply(turnInto(s, blockUnitAt(s.doc, l1)!, 'text')!);
    const names = s.doc.content.content.map((n) => n.type.name);
    expect(names.slice(-2)).toEqual(['paragraph', 'bulletList']);
    expect(() => s.doc.check()).not.toThrow();
  });
});
