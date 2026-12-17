import { getSchema } from '@tiptap/react';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { buildExtensions } from './extensions';
import { focusEndParagraph, indentIntoToggle, liftOutOfToggle } from './extensions/block-flow';
import { blockUnitAt, turnInto } from './extensions/block-utils';

/** 토글 아래로 자유롭게 쓰기 (노션처럼) */
const schema = getSchema(buildExtensions());
const p = (text?: string) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });
const toggle = (title: string, body: object[], attrs: object = {}) => ({
  type: 'toggle', attrs: { open: true, ...attrs },
  content: [{ type: 'toggleSummary', content: [{ type: 'text', text: title }] }, { type: 'toggleContent', content: body }],
});
const make = (content: object[]) => EditorState.create({ schema, doc: schema.nodeFromJSON({ type: 'doc', content }) });
/** 문서에서 text 가 들어 있는 글 블록의 끝으로 커서 */
const cursorAtEndOf = (s: EditorState, text: string) => {
  let pos = -1;
  s.doc.descendants((n, at) => {
    if (pos < 0 && n.isTextblock && n.textContent === text) pos = at + 1 + n.content.size;
    return pos < 0;
  });
  if (pos < 0) throw new Error(`no ${text}`);
  return s.apply(s.tr.setSelection(TextSelection.create(s.doc, pos)));
};
const outline = (s: EditorState) => (s.doc.toJSON().content as { type: string; attrs?: { level?: number }; content?: { content?: { content?: { text: string }[] }[] }[] }[]).map((n) =>
  n.type === 'toggle' ? `toggle[${(n.content?.[1]?.content ?? []).map((b) => b.content?.[0]?.text ?? '∅').join(',')}]` : `${n.type}:${(n.content as { text?: string }[] | undefined)?.[0]?.text ?? '∅'}`);

describe('문서 끝 토글 아래 새 줄', () => {
  it('마지막 블록이 토글이면 그 아래 빈 줄을 만들고 커서를 옮긴다', () => {
    let s = make([toggle('제목', [p('안')])]);
    s = s.apply(focusEndParagraph(s));
    expect(outline(s)).toEqual(['toggle[안]', 'paragraph:∅']);
    expect(s.selection.$from.parent.type.name).toBe('paragraph');
    expect(s.selection.$from.depth).toBe(1);
    // 이미 빈 줄이 있으면 새로 만들지 않는다
    s = s.apply(focusEndParagraph(s));
    expect(s.doc.childCount).toBe(2);
  });
});

describe('토글 안·밖으로 옮기기', () => {
  it('Shift+Tab: 토글 본문 줄을 토글 바로 아래로 꺼낸다', () => {
    let s = cursorAtEndOf(make([toggle('제목', [p('하나'), p('둘')]), p('뒤')]), '둘');
    s = s.apply(liftOutOfToggle(s)!);
    expect(outline(s)).toEqual(['toggle[하나]', 'paragraph:둘', 'paragraph:뒤']);
    expect(s.selection.$from.parent.textContent).toBe('둘');
    expect(s.selection.$from.parentOffset).toBe(1);
  });

  it('본문의 유일한 줄을 꺼내면 본문엔 빈 줄이 남는다', () => {
    let s = cursorAtEndOf(make([toggle('제목', [p('혼자')])]), '혼자');
    s = s.apply(liftOutOfToggle(s)!);
    expect(outline(s)).toEqual(['toggle[∅]', 'paragraph:혼자']);
    expect(s.selection.$from.parent.textContent).toBe('혼자');
  });

  it('Tab: 토글 바로 아래 줄을 그 토글 본문 끝으로 넣고 접혀 있으면 펼친다', () => {
    let s = cursorAtEndOf(make([toggle('제목', [p('하나')], { open: false }), p('넣을 줄')]), '넣을 줄');
    s = s.apply(indentIntoToggle(s)!);
    expect(outline(s)).toEqual(['toggle[하나,넣을 줄]']);
    expect(s.doc.child(0).attrs.open).toBe(true);
    expect(s.selection.$from.parent.textContent).toBe('넣을 줄');
    // 빈 본문이면 빈 줄을 대신한다
    let e = cursorAtEndOf(make([toggle('제목', [p()]), p('첫 줄')]), '첫 줄');
    e = e.apply(indentIntoToggle(e)!);
    expect(outline(e)).toEqual(['toggle[첫 줄]']);
    // 앞이 토글이 아니면 아무 것도 하지 않는다
    expect(indentIntoToggle(cursorAtEndOf(make([p('a'), p('b')]), 'b'))).toBeNull();
  });
});

describe('토글 제목 크기', () => {
  it('토글 제목 1·2·3 으로 전환하고, 이미 토글이면 크기만 바꾼다', () => {
    let s = make([p('큰 제목'), p('본문')]);
    s = s.apply(turnInto(s, blockUnitAt(s.doc, 1)!, 'toggle1')!);
    expect(s.doc.child(0).type.name).toBe('toggle');
    expect(s.doc.child(0).attrs.level).toBe(1);
    s = s.apply(turnInto(s, blockUnitAt(s.doc, 1)!, 'toggle3')!);
    expect(s.doc.child(0).attrs.level).toBe(3);
    expect(s.doc.child(0).firstChild!.textContent).toBe('큰 제목');
    expect(turnInto(s, blockUnitAt(s.doc, 1)!, 'toggle3')).toBeNull();
    // HTML 저장·불러오기에서 크기 유지
    const dom = schema.nodeFromJSON(toggle('t', [p()], { level: 2 }));
    expect(dom.attrs.level).toBe(2);
  });
});
