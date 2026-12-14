import { describe, expect, it } from 'vitest';
import { canAddGroup, countFilters, isCompleteFilter, pruneFilters, updateAt } from './filter-tree';
import { docToText, textToDoc } from './template-body';
import { OPERATORS, effType, isFilterGroup, isReadonlyProp, type FilterNode, type PropType } from './types';

const leaf = (value?: unknown, operator = 'equals'): FilterNode => ({ propertyId: 'p', operator, ...(value !== undefined ? { value } : {}) });

describe('filter tree helpers', () => {
  it('isCompleteFilter: value-less operators, relative dates with days', () => {
    expect(isCompleteFilter({ propertyId: 'p', operator: 'is_empty' })).toBe(true);
    expect(isCompleteFilter({ propertyId: 'p', operator: 'equals' })).toBe(false);
    expect(isCompleteFilter({ propertyId: 'p', operator: 'equals', value: '' })).toBe(false);
    expect(isCompleteFilter({ propertyId: 'p', operator: 'equals', value: { relative: 'today' } })).toBe(true);
    expect(isCompleteFilter({ propertyId: 'p', operator: 'equals', value: { relative: 'past_days' } })).toBe(false);
    expect(isCompleteFilter({ propertyId: 'p', operator: 'equals', value: { relative: 'past_days', days: 7 } })).toBe(true);
    expect(isCompleteFilter({ propertyId: 'p', operator: 'equals', value: { relative: 'next_days', days: 0 } })).toBe(false);
  });

  it('pruneFilters drops incomplete leaves and empty groups recursively', () => {
    const tree: FilterNode[] = [
      leaf('a'),
      leaf(undefined),
      { mode: 'or', filters: [leaf(undefined), { mode: 'and', filters: [leaf(undefined)] }] },
      { mode: 'or', filters: [leaf('x'), { mode: 'and', filters: [leaf('y'), leaf(undefined)] }] },
    ];
    expect(pruneFilters(tree)).toEqual([
      leaf('a'),
      { mode: 'or', filters: [leaf('x'), { mode: 'and', filters: [leaf('y')] }] },
    ]);
    expect(countFilters(tree)).toBe(3);
    expect(pruneFilters(undefined)).toEqual([]);
  });

  it('updateAt replaces and removes nested nodes immutably', () => {
    const tree: FilterNode[] = [leaf('a'), { mode: 'or', filters: [leaf('b'), leaf('c')] }];
    const replaced = updateAt(tree, [1, 0], leaf('z'));
    expect(replaced[1]).toEqual({ mode: 'or', filters: [leaf('z'), leaf('c')] });
    expect(tree[1]).toEqual({ mode: 'or', filters: [leaf('b'), leaf('c')] });
    const removed = updateAt(tree, [1, 1], null);
    expect(removed[1]).toEqual({ mode: 'or', filters: [leaf('b')] });
    expect(updateAt(tree, [0], null)).toHaveLength(1);
  });

  it('allows groups two levels deep only (matches the server limit)', () => {
    expect(canAddGroup(0)).toBe(true);
    expect(canAddGroup(1)).toBe(true);
    expect(canAddGroup(2)).toBe(false);
    expect(isFilterGroup({ mode: 'and', filters: [] })).toBe(true);
    expect(isFilterGroup(leaf('a'))).toBe(false);
  });
});

describe('property type helpers', () => {
  const p = (type: PropType, config = {}) => ({ type, config });
  it('maps system and computed types to their filter type', () => {
    expect(effType(p('CREATED_TIME'))).toBe('DATE');
    expect(effType(p('LAST_EDITED_TIME'))).toBe('DATE');
    expect(effType(p('CREATED_BY'))).toBe('PERSON');
    expect(effType(p('LAST_EDITED_BY'))).toBe('PERSON');
    expect(effType(p('UNIQUE_ID'))).toBe('NUMBER');
    expect(effType(p('FORMULA', { resultType: 'DATE' }))).toBe('DATE');
    expect(effType(p('STATUS'))).toBe('STATUS');
    expect(isReadonlyProp(p('UNIQUE_ID'))).toBe(true);
    expect(isReadonlyProp(p('EMAIL'))).toBe(false);
  });
  it('offers operators for every new filterable type', () => {
    for (const t of ['STATUS', 'EMAIL', 'PHONE'] as const) expect(OPERATORS[t]?.length).toBeGreaterThan(0);
    expect(OPERATORS.STATUS.map((o) => o.value)).toContain('in_group');
    expect(OPERATORS.PERSON.map((o) => o.value)).toEqual(expect.arrayContaining(['contains', 'equals']));
  });
});

describe('row template body', () => {
  it('round-trips plain paragraphs', () => {
    const doc = textToDoc('첫 줄\n\n셋째 줄');
    expect(doc?.content).toHaveLength(3);
    expect(docToText(doc)).toBe('첫 줄\n\n셋째 줄');
    expect(textToDoc('   ')).toBeNull();
  });
  it('flattens block structure into lines', () => {
    const doc = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '안건' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '하나' }] }] }] },
    ] };
    expect(docToText(doc)).toBe('안건\n하나');
  });
});
