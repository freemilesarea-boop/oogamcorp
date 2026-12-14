import { Mark, mergeAttributes } from '@tiptap/react';

/**
 * 노션식 색상 팔레트. 문서에는 색 이름(예: 'red')만 저장하고, 실제 색은 editor.css 의
 * CSS 변수(라이트/다크 각각)로 그린다 → 다크 모드에서도 읽기 쉬운 대비 유지.
 */
export const DOC_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type DocColor = (typeof DOC_COLORS)[number];

export const COLOR_LABELS: Record<DocColor | 'default', string> = {
  default: '기본',
  gray: '회색',
  brown: '갈색',
  orange: '주황',
  yellow: '노랑',
  green: '초록',
  blue: '파랑',
  purple: '보라',
  pink: '분홍',
  red: '빨강',
};

export const isDocColor = (v: unknown): v is DocColor => typeof v === 'string' && (DOC_COLORS as readonly string[]).includes(v);

/** 블록 색상 값: 'red'(글자) 또는 'red_background'(배경) */
export const isBlockColor = (v: unknown): v is string =>
  typeof v === 'string' && (isDocColor(v) || (v.endsWith('_background') && isDocColor(v.slice(0, -'_background'.length))));

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    docColors: {
      /** 선택 영역 글자색 (null = 기본) */
      setTextColor: (color: DocColor | null) => ReturnType;
      /** 선택 영역 형광펜(배경색) (null = 없음) */
      setBgColor: (color: DocColor | null) => ReturnType;
    };
  }
}

/** 글자색 마크 */
export const TextColor = Mark.create({
  name: 'textColor',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => {
          const c = el.getAttribute('data-text-color');
          return isDocColor(c) ? c : null;
        },
        renderHTML: (attrs) => (isDocColor(attrs.color) ? { 'data-text-color': attrs.color } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-text-color]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          color ? commands.setMark(this.name, { color }) : commands.unsetMark(this.name),
    };
  },
});

/** 배경색(형광펜) 마크 */
export const BgColor = Mark.create({
  name: 'bgColor',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => {
          const c = el.getAttribute('data-bg-color');
          return isDocColor(c) ? c : null;
        },
        renderHTML: (attrs) => (isDocColor(attrs.color) ? { 'data-bg-color': attrs.color } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-bg-color]' }, { tag: 'mark', getAttrs: () => ({ color: 'yellow' }) }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      setBgColor:
        (color) =>
        ({ commands }) =>
          color ? commands.setMark(this.name, { color }) : commands.unsetMark(this.name),
    };
  },
});
