import { describe, expect, it } from 'vitest';
import {
  childrenOf,
  documentEquals,
  emptyDocument,
  parentKey,
  withNode,
  withoutNode,
} from '../../src/model/document';
import { canonicalNumber, canonicalizeValue } from '../../src/model/numbers';
import type { CrystalNode } from '../../src/model/types';

const node = (id: string, parentId: string | null): CrystalNode => ({
  id,
  type: 'rect',
  pageId: 'p1',
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10 },
  text: null,
});

describe('document helpers', () => {
  it('keys page roots by page and children by parent', () => {
    expect(parentKey('p1', null)).toBe('page:p1');
    expect(parentKey('p1', 'frame')).toBe('node:frame');
  });

  it('withNode appends to sibling order and childrenOf reads it back', () => {
    let doc = emptyDocument();
    doc = { ...doc, pages: [{ id: 'p1', name: 'Home' }] };
    doc = withNode(doc, node('a', null));
    doc = withNode(doc, node('b', null));
    doc = withNode(doc, node('c', 'a'), 0);
    expect(childrenOf(doc, 'page:p1')).toEqual(['a', 'b']);
    expect(childrenOf(doc, 'node:a')).toEqual(['c']);
    expect(childrenOf(doc, 'node:zzz')).toEqual([]);
  });

  it('documentEquals ignores Map insertion order but not sibling order', () => {
    const base = { ...emptyDocument(), pages: [{ id: 'p1', name: 'Home' }] };
    const ab = withNode(withNode(base, node('a', null)), node('b', null));
    const ba = withNode(withNode(base, node('b', null)), node('a', null));
    expect(documentEquals(ab, ba)).toBe(false);
    const ab2 = withNode(withNode(base, node('b', null), 0), node('a', null), 0);
    expect(documentEquals(ab, ab2)).toBe(true);
  });

  it('documentEquals treats a stale empty childOrder entry as absent', () => {
    const base = { ...emptyDocument(), pages: [{ id: 'p1', name: 'Home' }] };
    const withF = withNode(base, node('F', null));
    const withC = withNode(withF, node('C', 'F'));
    // Removing C leaves F with zero children — the 'node:F' entry must not linger as [].
    expect(documentEquals(withoutNode(withC, 'C'), withF)).toBe(true);
  });

  it('canonicalNumber keeps 4 decimals and no negative zero', () => {
    expect(canonicalNumber(1.23456789)).toBe(1.2346);
    expect(canonicalNumber(-0)).toBe(0);
    expect(Object.is(canonicalNumber(-0.00001), 0)).toBe(true);
    expect(canonicalizeValue({ a: [1.00001, 'x', true, null] })).toEqual({
      a: [1, 'x', true, null],
    });
  });
});
