import { Extension } from '@tiptap/react';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * 업로드 중 자리 표시 (로컬 전용 데코레이션).
 * 문서(Yjs)에는 아무것도 넣지 않으므로 다른 협업자에게는 깨진 노드가 보이지 않고, 업로드가 끝난 뒤에만 실제 블록이 삽입된다.
 * 자리 표시는 문서 변경(내 편집·다른 사람 편집)에 따라 위치가 함께 이동한다.
 */
export const uploadPlaceholderKey = new PluginKey<DecorationSet>('mediaUploadPlaceholder');

type Meta = { add: { id: string; pos: number; dom: HTMLElement } } | { remove: string };

export function addPlaceholder(tr: Transaction, id: string, pos: number, dom: HTMLElement): Transaction {
  return tr.setMeta(uploadPlaceholderKey, { add: { id, pos, dom } } satisfies Meta);
}

export function removePlaceholder(tr: Transaction, id: string): Transaction {
  return tr.setMeta(uploadPlaceholderKey, { remove: id } satisfies Meta);
}

export function findPlaceholder(state: EditorState, id: string): number | null {
  const set = uploadPlaceholderKey.getState(state);
  const found = set?.find(undefined, undefined, (spec) => spec.id === id);
  return found?.length ? found[0].from : null;
}

export const UploadPlaceholder = Extension.create({
  name: 'mediaUploadPlaceholder',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: uploadPlaceholderKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            let next = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(uploadPlaceholderKey) as Meta | undefined;
            if (meta && 'add' in meta) {
              const pos = Math.max(0, Math.min(meta.add.pos, tr.doc.content.size));
              next = next.add(tr.doc, [Decoration.widget(pos, meta.add.dom, { id: meta.add.id, key: `upload-${meta.add.id}`, side: -1, ignoreSelection: true })]);
            } else if (meta && 'remove' in meta) {
              next = next.remove(next.find(undefined, undefined, (spec) => spec.id === meta.remove));
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            return uploadPlaceholderKey.getState(state);
          },
        },
      }),
    ];
  },
});
