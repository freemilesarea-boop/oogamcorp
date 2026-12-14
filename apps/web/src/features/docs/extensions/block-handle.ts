import { Extension } from '@tiptap/react';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { blockUnitAt, duplicateBlock, moveBlock, selectionUnit, type BlockUnit } from './block-utils';

export interface BlockHandleOptions {
  /** 핸들 클릭 → 블록 메뉴 열기 (pos = 블록 시작 위치) */
  onOpenMenu: (pos: number, anchor: DOMRect) => void;
}

export const blockHandleKey = new PluginKey('blockHandle');

/**
 * 블록 드래그 핸들(⋮⋮) + 블록 이동/복제 단축키.
 *
 * 성능: React 를 거치지 않는 단일 DOM 요소를 재사용한다. mousemove 는 requestAnimationFrame 으로
 * 프레임당 1회만 처리하고, 가리키는 블록이 바뀐 경우에만 위치 스타일 2개를 고친다 → 블록이 수천 개여도
 * 다른 블록은 다시 그리지 않는다.
 */
export const BlockHandle = Extension.create<BlockHandleOptions>({
  name: 'blockHandle',
  addOptions() {
    return { onOpenMenu: () => {} };
  },
  addKeyboardShortcuts() {
    const move = (dir: -1 | 1) => () => {
      const { state, view } = this.editor;
      const unit = selectionUnit(state);
      if (!unit) return false;
      const tr = state.tr;
      if (moveBlock(tr, unit, dir) === null) return true;
      view.dispatch(tr.scrollIntoView());
      return true;
    };
    return {
      'Alt-Shift-ArrowUp': move(-1),
      'Alt-Shift-ArrowDown': move(1),
      'Mod-d': () => {
        const { state, view } = this.editor;
        const unit = selectionUnit(state);
        if (!unit) return false;
        view.dispatch(duplicateBlock(state.tr, unit).scrollIntoView());
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin({
        key: blockHandleKey,
        view: (view) => new HandleView(view, options),
      }),
    ];
  },
});

class HandleView {
  private handle: HTMLButtonElement;
  private host: HTMLElement | null;
  private unit: BlockUnit | null = null;
  private frame = 0;
  private lastEvent: MouseEvent | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly view: EditorView, private readonly options: BlockHandleOptions) {
    const h = document.createElement('button');
    h.type = 'button';
    h.className = 'doc-block-handle';
    h.draggable = true;
    h.setAttribute('aria-label', '블록 메뉴 (끌어서 이동)');
    h.setAttribute('data-testid', 'block-handle');
    h.tabIndex = -1;
    h.innerHTML = '<svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true"><circle cx="2.5" cy="3" r="1.3"/><circle cx="7.5" cy="3" r="1.3"/><circle cx="2.5" cy="8" r="1.3"/><circle cx="7.5" cy="8" r="1.3"/><circle cx="2.5" cy="13" r="1.3"/><circle cx="7.5" cy="13" r="1.3"/></svg>';
    h.style.display = 'none';
    this.handle = h;
    this.host = view.dom.parentElement;
    if (this.host) {
      if (getComputedStyle(this.host).position === 'static') this.host.style.position = 'relative';
      this.host.appendChild(h);
    }
    // 본문 왼쪽 여백(핸들 자리)에서도 반응하도록 창 전체에서 받되, 편집기 범위 밖이면 숨긴다
    window.addEventListener('mousemove', this.onMouseMove, { passive: true });
    h.addEventListener('mousedown', (e) => e.stopPropagation());
    h.addEventListener('mouseenter', () => this.cancelHide());
    h.addEventListener('click', this.onClick);
    h.addEventListener('dragstart', this.onDragStart);
    h.addEventListener('dragend', () => {
      this.handle.classList.remove('is-dragging');
      this.hide();
    });
  }

  private onMouseMove = (e: MouseEvent) => {
    if (!this.view.editable) return;
    this.lastEvent = e;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.lastEvent) this.track(this.lastEvent);
    });
  };

  private track(e: MouseEvent) {
    if (e.target === this.handle || this.handle.contains(e.target as Node)) return;
    const rect = this.view.dom.getBoundingClientRect();
    if (e.clientY < rect.top || e.clientY > rect.bottom || e.clientX < rect.left - 64 || e.clientX > rect.right + 16) return this.scheduleHide();
    // 왼쪽 여백(핸들 영역)에 있어도 해당 줄의 블록을 찾는다
    const left = Math.max(e.clientX, rect.left + 1);
    const found = this.view.posAtCoords({ left: Math.min(left, rect.right - 1), top: e.clientY });
    if (!found) return this.scheduleHide();
    const unit = found.inside >= 0 ? blockUnitAt(this.view.state.doc, found.inside, true) : blockUnitAt(this.view.state.doc, found.pos);
    if (!unit) return this.scheduleHide();
    this.cancelHide();
    if (this.unit && this.unit.pos === unit.pos && this.unit.node === unit.node && this.handle.style.display !== 'none') return;
    this.unit = unit;
    this.place(unit);
  }

  private place(unit: BlockUnit) {
    const dom = this.view.nodeDOM(unit.pos) as HTMLElement | null;
    if (!dom || !this.host || !(dom instanceof HTMLElement)) return;
    const hostRect = this.host.getBoundingClientRect();
    const r = dom.getBoundingClientRect();
    // 첫 줄 높이에 맞춰 세로 가운데 (제목은 줄이 높다)
    const style = getComputedStyle(dom);
    const lh = parseFloat(style.lineHeight) || 24;
    const top = r.top - hostRect.top + (parseFloat(style.paddingTop) || 0) + Math.min(lh, r.height) / 2 - 12;
    this.handle.style.top = `${Math.max(0, top)}px`;
    this.handle.style.left = `${r.left - hostRect.left - 26}px`;
    this.handle.style.display = '';
  }

  private scheduleHide() {
    if (this.hideTimer || this.handle.style.display === 'none') return;
    this.hideTimer = setTimeout(() => this.hide(), 250);
  }

  private cancelHide() {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }

  private hide() {
    this.cancelHide();
    this.handle.style.display = 'none';
    this.unit = null;
  }

  private onClick = (e: MouseEvent) => {
    e.preventDefault();
    const unit = this.currentUnit();
    if (!unit) return;
    const { state } = this.view;
    try {
      this.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, unit.pos)));
    } catch {
      /* 선택 불가 노드 */
    }
    this.options.onOpenMenu(unit.pos, this.handle.getBoundingClientRect());
  };

  private onDragStart = (e: DragEvent) => {
    const unit = this.currentUnit();
    if (!unit || !e.dataTransfer) return;
    const { state } = this.view;
    const sel = NodeSelection.create(state.doc, unit.pos);
    this.view.dispatch(state.tr.setSelection(sel));
    const slice = sel.content();
    // ProseMirror 기본 드롭 처리(이동)를 그대로 사용
    (this.view as unknown as { dragging: { slice: typeof slice; move: boolean } | null }).dragging = { slice, move: true };
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.clearData();
    const text = slice.content.textBetween(0, slice.content.size, '\n\n');
    e.dataTransfer.setData('text/plain', text);
    const dom = this.view.nodeDOM(unit.pos);
    if (dom instanceof HTMLElement) e.dataTransfer.setDragImage(dom, 0, 0);
    this.handle.classList.add('is-dragging');
  };

  /** 문서가 바뀌었을 수 있으므로 저장된 위치를 다시 확인 */
  private currentUnit(): BlockUnit | null {
    if (!this.unit) return null;
    const node = this.view.state.doc.nodeAt(this.unit.pos);
    if (node !== this.unit.node) {
      const again = node ? blockUnitAt(this.view.state.doc, this.unit.pos, true) : null;
      this.unit = again;
    }
    return this.unit;
  }

  update(view: EditorView, prev: { doc: unknown }) {
    if (view.state.doc !== prev.doc && this.unit) {
      // 위치가 밀렸을 수 있음 — 다음 마우스 이동 때 다시 계산
      if (!this.handle.classList.contains('is-dragging')) this.hide();
    }
  }

  destroy() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.cancelHide();
    window.removeEventListener('mousemove', this.onMouseMove);
    this.handle.remove();
  }
}
