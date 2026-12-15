import { beforeEach, describe, expect, it, vi } from 'vitest';

const createDatabase = vi.fn();
let failWith: Error | null = null;
vi.mock('@/features/databases/api', () => ({
  createDatabase: async (...a: unknown[]) => {
    if (failWith) throw failWith;
    return createDatabase(...a);
  },
}));
const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { loading: () => 't', success: () => undefined, error: (m: string) => toastError(m) } }));

const { databaseSlashItems, insertNewInlineDatabase } = await import('./extensions/database-slash');
const { filterSlashItems } = await import('./extensions/slash-command');

function fakeEditor() {
  const calls: unknown[] = [];
  const chain = {
    focus: () => chain,
    insertContentAt: (pos: number, content: unknown) => { calls.push({ pos, content }); return chain; },
    insertInlineDatabase: (attrs: unknown) => { calls.push({ attrs }); return chain; },
    run: () => true,
  };
  return { calls, editor: { state: { selection: { from: 5 }, doc: { content: { size: 40 } } }, chain: () => chain } };
}

describe('database slash items', () => {
  beforeEach(() => {
    createDatabase.mockReset();
    failWith = null;
  });

  it('lists inline kinds and the linked view under the 데이터베이스 group', () => {
    const items = databaseSlashItems('page-1');
    expect(items.every((i) => i.group === 'database')).toBe(true);
    expect(items.map((i) => i.title)).toEqual(expect.arrayContaining(['표 데이터베이스(인라인)', '보드', '캘린더', '기존 데이터베이스 연결']));
    expect(filterSlashItems(items, 'database').length).toBe(items.length);
    expect(filterSlashItems(items, 'kanban').map((i) => i.key)).toEqual(['db-board']);
  });

  it('creates a page-owned inline database and inserts the block at the cursor', async () => {
    createDatabase.mockResolvedValue({ id: 'db-1' });
    const { editor, calls } = fakeEditor();
    await insertNewInlineDatabase(editor as never, 'page-1', 'BOARD');
    expect(createDatabase).toHaveBeenCalledWith({ name: '제목 없는 데이터베이스', parentPageId: 'page-1', isInline: true, viewType: 'BOARD' });
    expect(calls).toEqual([{ pos: 5, content: { type: 'inlineDatabase', attrs: { databaseId: 'db-1', blockId: null, linked: false } } }]);
  });

  it('does not insert a block when creation fails', async () => {
    failWith = new Error('권한 없음');
    const { editor, calls } = fakeEditor();
    await insertNewInlineDatabase(editor as never, 'page-1', 'TABLE');
    expect(calls).toEqual([]);
    expect(toastError).toHaveBeenCalledWith('권한 없음');
  });

  it('linked view inserts an empty block with a fresh block id', () => {
    const { editor, calls } = fakeEditor();
    databaseSlashItems('page-1').find((i) => i.key === 'db-linked')!.run(editor as never);
    const attrs = (calls[0] as { attrs: { databaseId: null; blockId: string; linked: boolean } }).attrs;
    expect(attrs.databaseId).toBeNull();
    expect(attrs.linked).toBe(true);
    expect(attrs.blockId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
