import { describe, expect, it } from 'vitest';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { merge3 } from '../../src/diff/merge3';
import { childrenOf, emptyDocument, withNode, withoutNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';

const node = (id: string, parentId: string | null, extra: Record<string, unknown> = {}): CrystalNode => ({
  id, type: id.startsWith('f') ? 'frame' : 'rect', pageId: 'p1', parentId, attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra }, text: null,
});
const setAttr = (doc: CrystalDocument, id: string, attrs: Record<string, unknown>): CrystalDocument => ({
  ...doc,
  nodes: new Map(doc.nodes).set(id, { ...doc.nodes.get(id)!, attrs: { ...doc.nodes.get(id)!.attrs, ...attrs } as CrystalNode['attrs'] }),
});
function base(): CrystalDocument {
  let doc: CrystalDocument = { ...emptyDocument(), pages: [{ id: 'p1', name: 'Home' }] };
  for (const n of [node('f1', null), node('a', 'f1'), node('b', 'f1'), node('c', null)]) doc = withNode(doc, n);
  return doc;
}

describe('merge3', () => {
  it('merges disjoint attributes of the same node without conflict', () => {
    const b = base();
    const ours = setAttr(b, 'a', { fill: '#ff0000' });
    const theirs = setAttr(b, 'a', { x: 99 });
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([]);
    expect(applyPatchToModel(theirs, patch).nodes.get('a')?.attrs).toMatchObject({ x: 99, fill: '#ff0000' });
  });

  it('the same attribute is a conflict resolved by policy, and the losing key leaves the patch', () => {
    const b = base();
    const ours = setAttr(b, 'a', { x: 5, y: 7 });
    const theirs = setAttr(b, 'a', { x: 99 });
    const theirsWin = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(theirsWin.conflicts).toEqual([{ kind: 'attr', id: 'a', attr: 'x', resolvedWith: 'theirs' }]);
    expect(theirsWin.patch).toEqual([{ op: 'set', id: 'a', attrs: { y: 7 }, unset: [] }]);
    const oursWin = merge3(b, ours, theirs, { sameAttr: 'ours' });
    expect(oursWin.patch).toEqual([{ op: 'set', id: 'a', attrs: { x: 5, y: 7 }, unset: [] }]);
    expect(applyPatchToModel(theirs, oursWin.patch).nodes.get('a')?.attrs.x).toBe(5);
  });

  it('theirs removal beats our edit; our removal beats their edit', () => {
    const b = base();
    const oursEdit = setAttr(b, 'a', { x: 5 });
    const theirsRemove = withoutNode(b, 'a');
    const r1 = merge3(b, oursEdit, theirsRemove, { sameAttr: 'theirs' });
    expect(r1.patch).toEqual([]);
    expect(r1.conflicts).toEqual([{ kind: 'removed', id: 'a', resolvedWith: 'theirs' }]);

    const oursRemove = withoutNode(b, 'a');
    const theirsEdit = setAttr(b, 'a', { x: 5 });
    const r2 = merge3(b, oursRemove, theirsEdit, { sameAttr: 'theirs' });
    expect(r2.patch).toEqual([{ op: 'remove', id: 'a' }]);
    expect(r2.conflicts).toEqual([{ kind: 'removed', id: 'a', resolvedWith: 'ours' }]);
  });

  it('drops an add under a parent theirs removed, together with its descendants', () => {
    const b = base();
    let ours = withNode(b, node('f2', 'f1'));
    ours = withNode(ours, node('d', 'f2'));
    const theirs = withoutNode(b, 'f1');
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(patch).toEqual([]);
    expect(conflicts.map((c) => c.id)).toEqual(['f2']);
  });

  it('drops an add whose id theirs already created', () => {
    const b = base();
    const ours = withNode(b, node('n', null, { x: 1 }));
    const theirs = withNode(b, node('n', null, { x: 2 }));
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(patch).toEqual([]);
    expect(conflicts).toEqual([{ kind: 'id-collision', id: 'n', resolvedWith: 'theirs' }]);
  });

  it('two reorders of one parent conflict; every child survives exactly once either way', () => {
    const b = base();
    const ours = { ...b, childOrder: new Map(b.childOrder).set('node:f1', ['b', 'a']) };
    const theirs = withNode({ ...b, childOrder: new Map(b.childOrder).set('node:f1', ['b', 'a']) }, node('z', 'f1'), 0);
    for (const sameAttr of ['ours', 'theirs'] as const) {
      const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr });
      expect(conflicts).toEqual([{ kind: 'reorder', id: 'f1', resolvedWith: sameAttr }]);
      const merged = applyPatchToModel(theirs, patch);
      expect([...childrenOf(merged, 'node:f1')].sort()).toEqual(['a', 'b', 'z']);
    }
  });

  it('move + set on the same node merge', () => {
    const b = base();
    const ours = withNode(withoutNode(b, 'b'), node('b', null), 0);
    const theirs = setAttr(b, 'b', { fill: '#00ff00' });
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('b')).toMatchObject({ parentId: null, attrs: { fill: '#00ff00' } });
  });
});
