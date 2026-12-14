/**
 * 빈 블록(임베드·북마크·페이지 링크)에서 보여 주는 입력 폼 (DOM NodeView 공용).
 * ProseMirror 밖에서 키 입력을 받도록 NodeView 의 stopEvent 와 함께 쓴다.
 */
export interface NodeInputOptions {
  placeholder: string;
  buttonLabel: string;
  ariaLabel: string;
  onSubmit: (value: string) => void;
  onInput?: (value: string) => void;
  onCancel?: () => void;
}

export function createNodeInput(opts: NodeInputOptions): { el: HTMLFormElement; input: HTMLInputElement; setError: (msg: string | null) => void } {
  const form = document.createElement('form');
  form.className = 'doc-node-input';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = opts.placeholder;
  input.setAttribute('aria-label', opts.ariaLabel);
  input.autocomplete = 'off';
  const btn = document.createElement('button');
  btn.type = 'submit';
  btn.textContent = opts.buttonLabel;
  const err = document.createElement('p');
  err.className = 'doc-node-input-error';
  err.setAttribute('role', 'alert');
  err.hidden = true;
  form.append(input, btn, err);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (v) opts.onSubmit(v);
  });
  input.addEventListener('input', () => opts.onInput?.(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      opts.onCancel?.();
    }
  });
  return {
    el: form,
    input,
    setError: (msg) => {
      err.hidden = !msg;
      err.textContent = msg ?? '';
    },
  };
}

/** NodeView 위치에서 속성 갱신 */
export function updateNodeAttrs(
  editor: { state: import('@tiptap/pm/state').EditorState; view: import('@tiptap/pm/view').EditorView },
  getPos: (() => number | undefined) | boolean,
  attrs: Record<string, unknown>,
): boolean {
  if (typeof getPos !== 'function') return false;
  const pos = getPos();
  if (typeof pos !== 'number') return false;
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return false;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
  return true;
}
