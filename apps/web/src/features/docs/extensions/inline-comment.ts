import { Mark, mergeAttributes } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { focusThread } from '../inline-comments/store';

/**
 * 선택 영역 댓글 표시 (13단계). 댓글 스레드 ID 를 가진 마크라서 공동 편집(Yjs)에서도 글자와 함께 움직인다.
 * - 서버는 스키마 비의존 변환이라 마크가 그대로 저장되고(ydoc.ts), 공개 보기·내보내기에서는 출력하지 않는다(page-render.ts).
 * - 강조 색은 열린(해결 안 된) 스레드만 InlineCommentStyles 가 CSS 로 칠한다 → 해결하면 강조가 사라진다.
 * - 클릭하면 댓글 패널에서 해당 스레드를 연다.
 * 이름(inlineComment)과 속성(threadId)은 서버 page-render.ts 의 INLINE_COMMENT_MARK 와 같아야 한다.
 */
export const InlineComment = Mark.create({
  name: 'inlineComment',
  inclusive: false,
  addAttributes() {
    return {
      threadId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs) => (attrs.threadId ? { 'data-comment-id': attrs.threadId } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'inline-comment' }), 0];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('inlineCommentClick'),
        props: {
          handleClick: (view, pos) => {
            const $pos = view.state.doc.resolve(pos);
            const mark = $pos.marks().find((m) => m.type.name === this.name) ?? $pos.nodeAfter?.marks.find((m) => m.type.name === this.name);
            const id = mark?.attrs.threadId as string | undefined;
            if (id) focusThread(id);
            return false;
          },
        },
      }),
    ];
  },
});
