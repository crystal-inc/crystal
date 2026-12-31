import { describe, expect, it } from 'vitest';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { diff } from '../../src/diff/diff';
import { merge3 } from '../../src/diff/merge3';
import {
  childrenOf,
  documentEquals,
  emptyDocument,
  withNode,
  withNodes,
  withNodeValue,
} from '../../src/model/document';
import type {
  CrystalDocument,
  CrystalNode,
  ParentKey,
} from '../../src/model/types';

const node = (
  id: string,
  parentId: string | null,
  attrs: CrystalNode['attrs'] = { name: id, x: 0 },
): CrystalNode => ({
  id,
  type: 'frame',
  pageId: 'p1',
  parentId,
  attrs,
  text: null,
});
const page: CrystalDocument = {
  ...emptyDocument(),
  pages: [{ id: 'p1', name: 'Home' }],
};

/** A map that counts how many times it is walked or copied whole. */
class CountedMap<K, V> extends Map<K, V> {
  walks = 0;
  override [Symbol.iterator]() {
    this.walks += 1;
    return super[Symbol.iterator]();
  }
  override keys() {
    this.walks += 1;
    return super.keys();
  }
}

describe('a small change to a large document', () => {
  /** A document of `count` frames whose attributes count how often they are listed. */
  const large = (count: number) => {
    let listed = 0;
    const nodes = Array.from({ length: count }, (_, i) =>
      node(
        `f${i}`,
        null,
        new Proxy({ name: `f${i}`, x: i } as CrystalNode['attrs'], {
          ownKeys(target) {
            listed += 1;
            return Reflect.ownKeys(target);
          },
        }),
      ),
    );
    const doc = withNodes(
      page,
      nodes.map((each) => ({ node: each })),
    );
    return { doc, listed: () => listed };
  };

  it('compares only the nodes the two sides do not share', () => {
    const { doc, listed } = large(200);
    const changed = withNode(doc, node('f7', null, { name: 'new', x: 7 }), 7);
    expect(diff(doc, changed)).toEqual([
      { op: 'set', id: 'f7', attrs: { name: 'new' }, unset: [] },
    ]);
    expect(diff(doc, doc)).toEqual([]);
    expect(merge3(doc, changed, doc, { sameAttr: 'theirs' }).patch).toEqual([
      { op: 'set', id: 'f7', attrs: { name: 'new' }, unset: [] },
    ]);
    expect(listed()).toBeLessThan(20);
  });

  it('inserts, compares, merges and applies without walking the document', () => {
    const { doc: plain } = large(500);
    const nodes = new CountedMap(plain.nodes);
    const doc = { ...plain, nodes };
    nodes.walks = 0;
    const ours = withNode(doc, node('new', null), 3);
    const theirs = withNodeValue(doc, node('f9', null, { name: 'x', x: 9 }));
    const { patch } = merge3(doc, ours, theirs, { sameAttr: 'theirs' });
    const merged = applyPatchToModel(theirs, patch);
    expect(nodes.walks).toBe(0);
    expect(patch).toEqual([{ op: 'add', node: node('new', null), index: 3 }]);
    expect(merged.nodes.get('f9')?.attrs.name).toBe('x');
    expect(childrenOf(merged, 'page:p1').slice(2, 5)).toEqual([
      'f2',
      'new',
      'f3',
    ]);
    expect(doc.nodes.has('new')).toBe(false);
  });

  it('walks only the branches that hold a change', () => {
    const parents = Array.from({ length: 50 }, (_, i) => `f${i}`);
    const nested = withNodes(
      large(50).doc,
      parents.map((id) => ({ node: node(`${id}-child`, id) })),
    );
    let asked = 0;
    class Asked extends Map<ParentKey, readonly string[]> {
      override get(key: ParentKey) {
        asked += 1;
        return super.get(key);
      }
    }
    const changed: CrystalDocument = {
      ...withNodeValue(nested, node('f7-child', 'f7', { name: 'new', x: 0 })),
      childOrder: new Asked(nested.childOrder),
    };
    expect(diff(nested, changed)).toEqual([
      { op: 'set', id: 'f7-child', attrs: { name: 'new' }, unset: [] },
    ]);
    expect(asked).toBeLessThan(10);
  });

  it('still sees a reordered list and a removal among shared nodes', () => {
    const { doc } = large(4);
    const reordered = {
      ...doc,
      childOrder: new Map([['page:p1', ['f1', 'f0', 'f2', 'f3']]] as const),
    };
    expect(diff(doc, reordered)).toEqual([
      {
        op: 'reorder',
        pageId: 'p1',
        parentId: null,
        order: ['f1', 'f0', 'f2', 'f3'],
      },
    ]);
    const nodes = new Map(doc.nodes);
    nodes.delete('f3');
    const without = {
      ...doc,
      nodes,
      childOrder: new Map([['page:p1', ['f0', 'f1', 'f2']]] as const),
    };
    expect(diff(doc, without)).toEqual([{ op: 'remove', id: 'f3' }]);
    expect(diff(without, doc)).toMatchObject([
      { op: 'add', node: { id: 'f3' }, index: 3 },
    ]);
  });

  it('inserts many nodes with one copy of the document', () => {
    const nodes = new CountedMap(large(50).doc.nodes);
    const doc = { ...large(50).doc, nodes };
    nodes.walks = 0;
    const placements: { node: CrystalNode; index?: number }[] = [
      { node: node('root', null), index: 1 },
      ...Array.from({ length: 100 }, (_, i) => ({
        node: node(`c${i}`, 'root'),
      })),
    ];
    const next = withNodes(doc, placements);
    expect(nodes.walks).toBeLessThanOrEqual(1);
    expect(childrenOf(next, 'page:p1').slice(0, 3)).toEqual([
      'f0',
      'root',
      'f1',
    ]);
    let each: CrystalDocument = doc;
    for (const { node: placed, index } of placements)
      each = withNode(each, placed, index);
    expect(documentEquals(next, each)).toBe(true);
    expect([...next.nodes.keys()]).toEqual([...each.nodes.keys()]);
  });

  it('places a node again where a list already holds it', () => {
    const { doc } = large(3);
    const next = withNodes(doc, [
      { node: node('f0', null) },
      { node: node('f2', null), index: 0 },
    ]);
    expect(childrenOf(next, 'page:p1')).toEqual(['f2', 'f1', 'f0']);
  });
});
