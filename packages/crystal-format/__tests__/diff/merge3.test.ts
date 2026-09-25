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
/** Promotes f1's children (a, b) to the page root, then removes the now-childless f1. */
function unwrapF1(doc: CrystalDocument): CrystalDocument {
  let d = withNode(withoutNode(doc, 'a'), node('a', null), 0);
  d = withNode(withoutNode(d, 'b'), node('b', null), 1);
  d = withoutNode(d, 'f1');
  return d;
}
function twoPageBase(): CrystalDocument {
  let doc: CrystalDocument = { ...emptyDocument(), pages: [{ id: 'p1', name: 'Home' }, { id: 'p2', name: 'Second' }] };
  doc = withNode(doc, { id: 'q', type: 'rect', pageId: 'p2', parentId: null, attrs: { name: 'q', x: 0, y: 0, w: 10, h: 10 }, text: null });
  return doc;
}
function removePage(doc: CrystalDocument, pageId: string): CrystalDocument {
  let next: CrystalDocument = { ...doc, pages: doc.pages.filter((p) => p.id !== pageId) };
  for (const rootId of [...(doc.childOrder.get(`page:${pageId}`) ?? [])]) next = withoutNode(next, rootId);
  const childOrder = new Map(next.childOrder);
  childOrder.delete(`page:${pageId}`);
  return { ...next, childOrder };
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

  it('C1: a type-changed (re-added) node is not an id-collision with theirs', () => {
    const b = base();
    const ours: CrystalDocument = { ...b, nodes: new Map(b.nodes).set('f1', { ...b.nodes.get('f1')!, type: 'section' }) };
    const theirs = setAttr(b, 'c', { x: 42 });
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('section');
    expect([...childrenOf(merged, 'node:f1')].sort()).toEqual(['a', 'b']);
    expect(merged.nodes.get('c')?.attrs).toMatchObject({ x: 42 });
  });

  it('P2: theirs adds a node into a subtree ours removes — the subtree and the addition survive', () => {
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = withNode(b, node('new', 'f1'));
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([{ kind: 'removed', id: 'f1', resolvedWith: 'theirs' }]);
    expect(patch).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(true);
    expect(merged.nodes.has('new')).toBe(true);
  });

  it('P3: theirs moves an existing node into a subtree ours removes — the subtree and the moved-in node survive', () => {
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = withNode(withoutNode(b, 'c'), node('c', 'f1'));
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([{ kind: 'removed', id: 'f1', resolvedWith: 'theirs' }]);
    expect(patch).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(true);
    expect(merged.nodes.get('c')?.parentId).toBe('f1');
  });

  it('P5: theirs unwraps f1, ours deletes f1 — a and b survive, two removed/theirs conflicts, no remove f1 in the patch', () => {
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = unwrapF1(b);
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect([...conflicts].sort((x, y) => (x.id! < y.id! ? -1 : 1))).toEqual([
      { kind: 'removed', id: 'a', resolvedWith: 'theirs' },
      { kind: 'removed', id: 'b', resolvedWith: 'theirs' },
    ]);
    expect(patch.some((op) => op.op === 'remove' && op.id === 'f1')).toBe(false);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('a')).toBe(true);
    expect(merged.nodes.has('b')).toBe(true);
  });

  it('P8: ours removes page p2, theirs edits a node on it — page removed, one page/ours conflict', () => {
    const b = twoPageBase();
    const ours = removePage(b, 'p2');
    const theirs = setAttr(b, 'q', { x: 5 });
    const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([{ kind: 'page', id: 'p2', resolvedWith: 'ours' }]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.pages.some((p) => p.id === 'p2')).toBe(false);
    expect(merged.nodes.has('q')).toBe(false);
  });
});
