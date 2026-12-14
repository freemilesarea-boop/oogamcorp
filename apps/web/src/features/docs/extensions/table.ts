import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { isDocColor } from './colors';

/** 셀 배경색 (노션 팔레트 이름 저장, 실제 색은 CSS 변수) */
const cellBackground = {
  background: {
    default: null,
    parseHTML: (el: HTMLElement) => {
      const v = el.getAttribute('data-bg');
      return isDocColor(v) ? v : null;
    },
    renderHTML: (attrs: Record<string, unknown>) => (isDocColor(attrs.background) ? { 'data-bg': attrs.background } : {}),
  },
};

export const DocTableCell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellBackground };
  },
});

export const DocTableHeader = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellBackground };
  },
});
