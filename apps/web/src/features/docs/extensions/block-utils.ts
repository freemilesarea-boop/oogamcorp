import type { Editor } from '@tiptap/react';
import { Fragment, type Node as PMNode, type ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { newBlockId } from './block-attrs';

/**
 * "블록" 단위 계산 (드래그 핸들·블록 메뉴·단축키 공통).
 * - 컨테이너(문서·단·토글 본문·콜아웃) 바로 아래 노드, 또는 목록 항목이 한 블록이다.
 * - 표 안은 표 전체가 한 블록이다.
 */
export const BLOCK_CONTAINERS = new Set(['doc', 'column', 'toggleContent', 'callout']);
const LIST_ITEMS = new Set(['listItem', 'taskItem']);

export interface BlockUnit {
  pos: number;
  node: PMNode;
  depth: number;
}

/** $pos 위치를 포함하는 블록 단위 (innerNode: $pos 바로 뒤의 노드까지 후보로 포함) */
export function blockUnitAt(doc: PMNode, pos: number, includeNodeAfter = false): BlockUnit | null {
  if (pos < 0 || pos > doc.content.size) return null;
  const $pos = doc.resolve(pos);
  // 표 안이면 가장 바깥 표
  for (let d = 1; d <= $pos.depth; d++) {
    if ($pos.node(d).type.name === 'table') return { pos: $pos.before(d), node: $pos.node(d), depth: d };
  }
  if (includeNodeAfter) {
    const after = $pos.nodeAfter;
    if (after && !after.isText && (after.type.name === 'table' || LIST_ITEMS.has(after.type.name) || BLOCK_CONTAINERS.has($pos.parent.type.name))) {
      return { pos, node: after, depth: $pos.depth + 1 };
    }
  }
  return unitFromResolved($pos);
}

function unitFromResolved($pos: ResolvedPos): BlockUnit | null {
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    const parent = $pos.node(d - 1);
    if (LIST_ITEMS.has(node.type.name) || BLOCK_CONTAINERS.has(parent.type.name)) return { pos: $pos.before(d), node, depth: d };
  }
  return null;
}

/** 현재 선택이 속한 블록 */
export function selectionUnit(state: EditorState): BlockUnit | null {
  const sel = state.selection;
  if (sel instanceof NodeSelection) {
    const u = blockUnitAt(state.doc, sel.from, true);
    if (u) return u;
  }
  return blockUnitAt(state.doc, sel.from);
}

/** 블록 id 를 지워 복제본의 앵커가 원본과 겹치지 않게 한다 */
function stripIds(node: PMNode): PMNode {
  const json = node.toJSON() as { attrs?: Record<string, unknown>; content?: unknown[] };
  const walk = (n: { attrs?: Record<string, unknown>; content?: unknown[] }) => {
    if (n.attrs && 'blockId' in n.attrs) n.attrs = { ...n.attrs, blockId: null };
    (n.content as { attrs?: Record<string, unknown>; content?: unknown[] }[] | undefined)?.forEach(walk);
  };
  walk(json);
  return node.type.schema.nodeFromJSON(json);
}

export function deleteBlock(tr: Transaction, unit: BlockUnit): Transaction {
  return tr.delete(unit.pos, unit.pos + unit.node.nodeSize);
}

export function duplicateBlock(tr: Transaction, unit: BlockUnit): Transaction {
  const end = unit.pos + unit.node.nodeSize;
  tr.insert(end, stripIds(unit.node));
  const sel = TextSelection.findFrom(tr.doc.resolve(end + 1), 1, true);
  if (sel) tr.setSelection(sel);
  return tr;
}

/** 같은 부모 안에서 위/아래 형제와 자리 바꾸기. 이동했으면 새 위치 반환 */
export function moveBlock(tr: Transaction, unit: BlockUnit, dir: -1 | 1): number | null {
  const $pos = tr.doc.resolve(unit.pos);
  const parent = $pos.parent;
  const index = $pos.index();
  const siblingIndex = index + dir;
  if (siblingIndex < 0 || siblingIndex >= parent.childCount) return null;
  const sibling = parent.child(siblingIndex);
  const selOffset = tr.selection.from - unit.pos;
  if (dir === -1) {
    const from = unit.pos - sibling.nodeSize;
    tr.replaceWith(from, unit.pos + unit.node.nodeSize, Fragment.from([unit.node, sibling]));
    restoreSelection(tr, from, selOffset, unit.node);
    return from;
  }
  const to = unit.pos + unit.node.nodeSize + sibling.nodeSize;
  tr.replaceWith(unit.pos, to, Fragment.from([sibling, unit.node]));
  const newPos = unit.pos + sibling.nodeSize;
  restoreSelection(tr, newPos, selOffset, unit.node);
  return newPos;
}

function restoreSelection(tr: Transaction, pos: number, offset: number, node: PMNode) {
  if (offset >= 0 && offset <= node.nodeSize) {
    const target = Math.min(pos + offset, tr.doc.content.size);
    try {
      const sel = TextSelection.near(tr.doc.resolve(target));
      tr.setSelection(sel);
      return;
    } catch {
      /* 아래로 */
    }
  }
  tr.setSelection(NodeSelection.create(tr.doc, pos));
}

/** 블록 링크용 id 확보 (없으면 새로 부여) */
export function ensureBlockId(editor: Editor, unit: BlockUnit): string | null {
  if (!('blockId' in unit.node.attrs)) return null;
  const existing = unit.node.attrs.blockId as string | null;
  if (existing) return existing;
  const id = newBlockId();
  editor.view.dispatch(editor.state.tr.setNodeMarkup(unit.pos, undefined, { ...unit.node.attrs, blockId: id }));
  return id;
}

export function setBlockColor(tr: Transaction, unit: BlockUnit, color: string | null): Transaction {
  if (!('blockColor' in unit.node.attrs)) return tr;
  return tr.setNodeMarkup(unit.pos, undefined, { ...unit.node.attrs, blockColor: color });
}

export type TurnInto = 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'ordered' | 'task' | 'toggle' | 'toggle1' | 'toggle2' | 'toggle3' | 'quote' | 'callout' | 'code';

/** 블록을 단순 블록 목록으로 펼치기 (목록 항목·토글·콜아웃·인용 → 안의 블록들) */
function flatten(node: PMNode): PMNode[] {
  const schema = node.type.schema;
  const name = node.type.name;
  if (LIST_ITEMS.has(name) || name === 'callout' || name === 'blockquote') {
    const out: PMNode[] = [];
    node.forEach((c) => out.push(c));
    return out;
  }
  if (name === 'toggle') {
    const out: PMNode[] = [];
    const summary = node.firstChild;
    out.push(schema.nodes.paragraph.create(null, summary?.content));
    node.lastChild?.forEach((c) => out.push(c));
    return out;
  }
  if (name === 'bulletList' || name === 'orderedList' || name === 'taskList') {
    const out: PMNode[] = [];
    node.forEach((item) => out.push(...flatten(item)));
    return out;
  }
  return [node];
}

/** 블록의 인라인 내용 (첫 텍스트 블록 기준) */
function inlineOf(node: PMNode): Fragment {
  if (node.isTextblock) return node.content;
  let found: Fragment | null = null;
  node.descendants((c) => {
    if (found) return false;
    if (c.isTextblock) {
      found = c.content;
      return false;
    }
    return true;
  });
  return found ?? Fragment.empty;
}

/** 전환(turn into): 블록의 첫 텍스트를 새 형식으로, 나머지 하위 블록은 뒤에 유지 */
export function turnInto(state: EditorState, unit: BlockUnit, target: TurnInto): Transaction | null {
  const { schema } = state;
  const n = schema.nodes;
  const parts = flatten(unit.node);
  if (!parts.length) return null;
  const [first, ...rest] = parts;
  if (!first.isTextblock && !LIST_ITEMS.has(first.type.name)) return null;
  const inline = inlineOf(first);
  const textOnly = (f: Fragment) => {
    let s = '';
    f.forEach((c) => {
      s += c.isText ? c.text : c.type.name === 'hardBreak' ? '\n' : '';
    });
    return s;
  };
  const para = (content: Fragment) => n.paragraph.create(null, content);
  const color = unit.node.attrs.blockColor ?? null;
  let replacement: PMNode[];
  const listItemParent = LIST_ITEMS.has(unit.node.type.name) ? state.doc.resolve(unit.pos).parent : null;
  switch (target) {
    case 'text':
      replacement = [n.paragraph.create({ blockColor: color }, inline), ...rest];
      break;
    case 'h1':
    case 'h2':
    case 'h3':
      replacement = [n.heading.create({ level: Number(target[1]), blockColor: color }, inline), ...rest];
      break;
    case 'code':
      replacement = [n.codeBlock.create(null, textOnly(inline) ? schema.text(textOnly(inline)) : null), ...rest];
      break;
    case 'quote':
      replacement = [n.blockquote.create({ blockColor: color }, [para(inline)]), ...rest];
      break;
    case 'callout':
      if (!n.callout) return null;
      replacement = [n.callout.create({ blockColor: color }, [para(inline), ...rest])];
      break;
    case 'toggle':
    case 'toggle1':
    case 'toggle2':
    case 'toggle3': {
      if (!n.toggle) return null;
      const level = target === 'toggle' ? 0 : Number(target[6]);
      // 이미 토글이면 크기만 바꾼다 (펼침·본문 유지)
      if (unit.node.type === n.toggle) {
        if ((unit.node.attrs.level ?? 0) === level) return null;
        return state.tr.setNodeMarkup(unit.pos, undefined, { ...unit.node.attrs, level });
      }
      replacement = [n.toggle.create({ open: true, level, blockColor: color }, [n.toggleSummary.create(null, inline), n.toggleContent.create(null, rest.length ? rest : [para(Fragment.empty)])])];
      break;
    }
    case 'bullet':
    case 'ordered':
    case 'task': {
      const listType = target === 'bullet' ? n.bulletList : target === 'ordered' ? n.orderedList : n.taskList;
      const itemType = target === 'task' ? n.taskItem : n.listItem;
      const item = itemType.create(target === 'task' ? { checked: false } : null, [para(inline), ...rest]);
      // 같은 종류 목록 안의 항목이면 형식만 유지
      if (listItemParent && listItemParent.type === listType) return null;
      replacement = [listType.create({ blockColor: color }, [item])];
      break;
    }
    default:
      return null;
  }
  const tr = state.tr;
  if (listItemParent) {
    // 목록 항목: 목록 밖으로 꺼내 교체 (목록을 둘로 나눈다)
    const $pos = state.doc.resolve(unit.pos);
    const listPos = $pos.before($pos.depth);
    const list = listItemParent;
    const index = $pos.index();
    const before: PMNode[] = [];
    const after: PMNode[] = [];
    list.forEach((c, _o, i) => {
      if (i < index) before.push(c);
      else if (i > index) after.push(c);
    });
    const nodes: PMNode[] = [];
    if (before.length) nodes.push(list.type.create(list.attrs, before));
    nodes.push(...replacement);
    if (after.length) nodes.push(list.type.create(list.attrs, after));
    // 상위가 목록 항목(중첩 목록)인데 결과가 목록이 아니면 스키마 위반 — 맞지 않으면 포기
    try {
      tr.replaceWith(listPos, listPos + list.nodeSize, nodes);
    } catch {
      return null;
    }
    const sel = TextSelection.findFrom(tr.doc.resolve(listPos + (before.length ? nodes[0].nodeSize : 0)), 1, true);
    if (sel) tr.setSelection(sel);
    return tr;
  }
  try {
    tr.replaceWith(unit.pos, unit.pos + unit.node.nodeSize, replacement);
  } catch {
    return null;
  }
  const sel = TextSelection.findFrom(tr.doc.resolve(unit.pos), 1, true);
  if (sel) tr.setSelection(sel);
  return tr;
}
