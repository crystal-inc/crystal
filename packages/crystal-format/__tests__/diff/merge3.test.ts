import { describe, expect, it } from 'vitest';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { merge3 } from '../../src/diff/merge3';
import {
  childrenOf,
  documentEquals,
  emptyDocument,
  withNode,
  withoutNode,
} from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';

const node = (
  id: string,
  parentId: string | null,
  extra: Record<string, unknown> = {},
): CrystalNode => ({
  id,
  type: id.startsWith('f') ? 'frame' : 'rect',
  pageId: 'p1',
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
  text: null,
});
const setAttr = (
  doc: CrystalDocument,
  id: string,
  attrs: Record<string, unknown>,
): CrystalDocument => ({
  ...doc,
  nodes: new Map(doc.nodes).set(id, {
    ...doc.nodes.get(id)!,
    attrs: { ...doc.nodes.get(id)!.attrs, ...attrs } as CrystalNode['attrs'],
  }),
});
function base(): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
  };
  for (const n of [
    node('f1', null),
    node('a', 'f1'),
    node('b', 'f1'),
    node('c', null),
  ])
    doc = withNode(doc, n);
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
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [
      { id: 'p1', name: 'Home' },
      { id: 'p2', name: 'Second' },
    ],
  };
  doc = withNode(doc, {
    id: 'q',
    type: 'rect',
    pageId: 'p2',
    parentId: null,
    attrs: { name: 'q', x: 0, y: 0, w: 10, h: 10 },
    text: null,
  });
  return doc;
}
function removePage(doc: CrystalDocument, pageId: string): CrystalDocument {
  let next: CrystalDocument = {
    ...doc,
    pages: doc.pages.filter((p) => p.id !== pageId),
  };
  for (const rootId of [...(doc.childOrder.get(`page:${pageId}`) ?? [])])
    next = withoutNode(next, rootId);
  const childOrder = new Map(next.childOrder);
  childOrder.delete(`page:${pageId}`);
  return { ...next, childOrder };
}
function setText(
  doc: CrystalDocument,
  id: string,
  text: CrystalNode['text'],
): CrystalDocument {
  return {
    ...doc,
    nodes: new Map(doc.nodes).set(id, { ...doc.nodes.get(id)!, text }),
  };
}
function retype(
  doc: CrystalDocument,
  id: string,
  type: CrystalNode['type'],
): CrystalDocument {
  return {
    ...doc,
    nodes: new Map(doc.nodes).set(id, { ...doc.nodes.get(id)!, type }),
  };
}
function pageDoc(nodes: readonly CrystalNode[]): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
  };
  for (const n of nodes) doc = withNode(doc, n);
  return doc;
}
function baseWithTokenSet(): CrystalDocument {
  return {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
    tokenSets: [
      {
        id: 's1',
        name: 'Set 1',
        status: 'enabled',
        tokens: [
          {
            path: 'color.a',
            type: 'color',
            value: { type: 'color', source: '#000' },
          },
        ],
      },
    ],
  };
}

describe('merge3', () => {
  it('merges disjoint attributes of the same node without conflict', () => {
    const b = base();
    const ours = setAttr(b, 'a', { fill: '#ff0000' });
    const theirs = setAttr(b, 'a', { x: 99 });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    expect(
      applyPatchToModel(theirs, patch).nodes.get('a')?.attrs,
    ).toMatchObject({ x: 99, fill: '#ff0000' });
  });

  it('the same attribute is a conflict resolved by policy, and the losing key leaves the patch', () => {
    const b = base();
    const ours = setAttr(b, 'a', { x: 5, y: 7 });
    const theirs = setAttr(b, 'a', { x: 99 });
    const theirsWin = merge3(b, ours, theirs, { sameAttr: 'theirs' });
    expect(theirsWin.conflicts).toEqual([
      { kind: 'attr', id: 'a', attr: 'x', resolvedWith: 'theirs' },
    ]);
    expect(theirsWin.patch).toEqual([
      { op: 'set', id: 'a', attrs: { y: 7 }, unset: [] },
    ]);
    const oursWin = merge3(b, ours, theirs, { sameAttr: 'ours' });
    expect(oursWin.patch).toEqual([
      { op: 'set', id: 'a', attrs: { x: 5, y: 7 }, unset: [] },
    ]);
    expect(
      applyPatchToModel(theirs, oursWin.patch).nodes.get('a')?.attrs.x,
    ).toBe(5);
  });

  it('theirs removal beats our edit; our removal beats their edit', () => {
    const b = base();
    const oursEdit = setAttr(b, 'a', { x: 5 });
    const theirsRemove = withoutNode(b, 'a');
    const r1 = merge3(b, oursEdit, theirsRemove, { sameAttr: 'theirs' });
    expect(r1.patch).toEqual([]);
    expect(r1.conflicts).toEqual([
      { kind: 'removed', id: 'a', resolvedWith: 'theirs' },
    ]);

    const oursRemove = withoutNode(b, 'a');
    const theirsEdit = setAttr(b, 'a', { x: 5 });
    const r2 = merge3(b, oursRemove, theirsEdit, { sameAttr: 'theirs' });
    expect(r2.patch).toEqual([{ op: 'remove', id: 'a' }]);
    expect(r2.conflicts).toEqual([
      { kind: 'removed', id: 'a', resolvedWith: 'ours' },
    ]);
  });

  it('drops an add under a parent theirs removed, together with its descendants', () => {
    const b = base();
    let ours = withNode(b, node('f2', 'f1'));
    ours = withNode(ours, node('d', 'f2'));
    const theirs = withoutNode(b, 'f1');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(patch).toEqual([]);
    expect(conflicts.map((c) => c.id)).toEqual(['f2']);
  });

  it('drops an add whose id theirs already created', () => {
    const b = base();
    const ours = withNode(b, node('n', null, { x: 1 }));
    const theirs = withNode(b, node('n', null, { x: 2 }));
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(patch).toEqual([]);
    expect(conflicts).toEqual([
      { kind: 'id-collision', id: 'n', resolvedWith: 'theirs' },
    ]);
  });

  it('two reorders of one parent conflict; every child survives exactly once either way', () => {
    const b = base();
    const ours = {
      ...b,
      childOrder: new Map(b.childOrder).set('node:f1', ['b', 'a']),
    };
    const theirs = withNode(
      { ...b, childOrder: new Map(b.childOrder).set('node:f1', ['b', 'a']) },
      node('z', 'f1'),
      0,
    );
    for (const sameAttr of ['ours', 'theirs'] as const) {
      const { patch, conflicts } = merge3(b, ours, theirs, { sameAttr });
      expect(conflicts).toEqual([
        { kind: 'reorder', id: 'f1', resolvedWith: sameAttr },
      ]);
      const merged = applyPatchToModel(theirs, patch);
      expect([...childrenOf(merged, 'node:f1')].sort()).toEqual([
        'a',
        'b',
        'z',
      ]);
    }
  });

  it('move + set on the same node merge', () => {
    const b = base();
    const ours = withNode(withoutNode(b, 'b'), node('b', null), 0);
    const theirs = setAttr(b, 'b', { fill: '#00ff00' });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('b')).toMatchObject({
      parentId: null,
      attrs: { fill: '#00ff00' },
    });
  });

  it('C1: a type-changed (re-added) node is not an id-collision with theirs', () => {
    const b = base();
    const ours: CrystalDocument = {
      ...b,
      nodes: new Map(b.nodes).set('f1', {
        ...b.nodes.get('f1')!,
        type: 'section',
      }),
    };
    const theirs = setAttr(b, 'c', { x: 42 });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('section');
    expect([...childrenOf(merged, 'node:f1')].sort()).toEqual(['a', 'b']);
    expect(merged.nodes.get('c')?.attrs).toMatchObject({ x: 42 });
  });

  it('P2: theirs adds a node into a subtree ours removes, the subtree and the addition survive', () => {
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = withNode(b, node('new', 'f1'));
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
    ]);
    expect(patch).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(true);
    expect(merged.nodes.has('new')).toBe(true);
  });

  it('P3: theirs moves an existing node into a subtree ours removes; the subtree and the moved-in node survive', () => {
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = withNode(withoutNode(b, 'c'), node('c', 'f1'));
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
    ]);
    expect(patch).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(true);
    expect(merged.nodes.get('c')?.parentId).toBe('f1');
  });

  it('P5: theirs unwraps f1, ours deletes f1; a and b survive, two removed/theirs conflicts, no remove f1 in the patch', () => {
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = unwrapF1(b);
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect([...conflicts].sort((x, y) => (x.id! < y.id! ? -1 : 1))).toEqual([
      { kind: 'removed', id: 'a', resolvedWith: 'theirs' },
      { kind: 'removed', id: 'b', resolvedWith: 'theirs' },
    ]);
    expect(patch.some((op) => op.op === 'remove' && op.id === 'f1')).toBe(
      false,
    );
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('a')).toBe(true);
    expect(merged.nodes.has('b')).toBe(true);
  });

  it('P8: ours removes page p2, theirs edits a node on it; page removed, one page/ours conflict', () => {
    const b = twoPageBase();
    const ours = removePage(b, 'p2');
    const theirs = setAttr(b, 'q', { x: 5 });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'page', id: 'p2', resolvedWith: 'ours' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.pages.some((p) => p.id === 'p2')).toBe(false);
    expect(merged.nodes.has('q')).toBe(false);
  });

  it('A: theirs already deleted a re-added top; the replacement and every re-added descendant are cancelled', () => {
    const b = base();
    const ours: CrystalDocument = {
      ...b,
      nodes: new Map(b.nodes).set('f1', {
        ...b.nodes.get('f1')!,
        type: 'section',
      }),
    };
    const theirs = withoutNode(b, 'f1');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(patch).toEqual([]);
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(false);
    expect(merged.nodes.has('a')).toBe(false);
    expect(merged.nodes.has('b')).toBe(false);
  });

  it('B: theirs unwraps a re-added top; no empty replacement comes back, escapees stay with no conflict on them', () => {
    const b = base();
    const ours: CrystalDocument = {
      ...b,
      nodes: new Map(b.nodes).set('f1', {
        ...b.nodes.get('f1')!,
        type: 'section',
      }),
    };
    const theirs = unwrapF1(b);
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(patch).toEqual([]);
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(false);
    expect(merged.nodes.get('a')?.parentId).toBe(null);
    expect(merged.nodes.get('b')?.parentId).toBe(null);
  });

  it("C: an escapee that exists in ours too is not reported as theirs' escapee", () => {
    const b = base();
    let ours = withNode(withoutNode(b, 'a'), node('a', null), 0);
    ours = withoutNode(ours, 'f1');
    const theirs = unwrapF1(b);
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'b', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('a')).toBe(true);
    expect(merged.nodes.has('b')).toBe(true);
  });

  it("reports a node ours removed with its parent that theirs moved out of it before ours' removal landed", () => {
    // Ours removes f1 and everything in it; theirs lifted a out first. The removal of f1 still
    // lands, a survives in theirs' place, and ours hears that its removal of a did not happen.
    const b = base();
    const ours = withoutNode(b, 'f1');
    const theirs = withNode(withoutNode(b, 'a'), node('a', null));
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual(
      expect.arrayContaining([
        { kind: 'removed', id: 'a', resolvedWith: 'theirs' },
      ]),
    );
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('f1')).toBe(false);
    expect(merged.nodes.has('b')).toBe(false);
    expect(merged.nodes.get('a')?.parentId).toBe(null);
  });

  it('reports a node ours reordered among its siblings that theirs had moved to another parent', () => {
    const b = base();
    // Ours puts c first on the page; theirs nested c under f1 meanwhile.
    const ours = withNode(withoutNode(b, 'c'), node('c', null), 0);
    const theirs = withNode(withoutNode(b, 'c'), node('c', 'f1'));
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'move', id: 'c', resolvedWith: 'theirs' },
    ]);
    expect(applyPatchToModel(theirs, patch).nodes.get('c')?.parentId).toBe(
      'f1',
    );
  });

  it('keeps the binding ours added beside the one theirs removed on the same node', () => {
    const gap = { source: '{space.md}' };
    const fill = { source: '{color.accent}' };
    const b = setAttr(base(), 'f1', { bind: { 'layout:gap': gap } });
    // Ours binds the fill; theirs typed a gap, which unbinds it. Neither touched the other's binding.
    const ours = setAttr(b, 'f1', {
      fill: '#5b6cff',
      bind: { 'layout:gap': gap, 'fill:fill:paint': fill },
    });
    const { bind: _unbound, ...unbound } = b.nodes.get('f1')!.attrs;
    const theirs = withNode(withoutNode(b, 'f1'), {
      ...b.nodes.get('f1')!,
      attrs: { ...unbound, gap: 0 } as CrystalNode['attrs'],
    });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch).nodes.get('f1')!.attrs;
    expect(merged.bind).toEqual({ 'fill:fill:paint': fill });
    expect(merged.gap).toBe(0);
  });

  it('resolves one binding both sides changed by policy and keeps the rest of ours', () => {
    const b = setAttr(base(), 'f1', {
      bind: { 'layout:gap': { source: '{space.md}' } },
    });
    const ours = setAttr(b, 'f1', {
      bind: {
        'layout:gap': { source: '{space.lg}' },
        'fill:fill:paint': { source: '{color.accent}' },
      },
    });
    const theirs = setAttr(b, 'f1', {
      bind: { 'layout:gap': { source: '{space.sm}' } },
    });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'attr', id: 'f1', attr: 'bind', resolvedWith: 'theirs' },
    ]);
    expect(
      applyPatchToModel(theirs, patch).nodes.get('f1')!.attrs.bind,
    ).toEqual({
      'layout:gap': { source: '{space.sm}' },
      'fill:fill:paint': { source: '{color.accent}' },
    });
  });

  it('D: a re-add group is all-or-nothing; one unplaceable member cancels the whole group, losing no node either side kept', () => {
    let d: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    for (const n of [
      node('f1', null),
      node('g', 'f1'),
      node('h', 'g'),
      node('c', null),
    ])
      d = withNode(d, n);

    let ours: CrystalDocument = {
      ...d,
      nodes: new Map(d.nodes).set('f1', {
        ...d.nodes.get('f1')!,
        type: 'section',
      }),
    };
    ours = withNode(withoutNode(ours, 'h'), node('h', null), 2);
    ours = withNode(withoutNode(ours, 'g'), node('g', 'c'), 0);

    const theirs = withoutNode(d, 'c');
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
    ]);
    expect(patch).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('frame');
    expect(merged.nodes.get('g')?.parentId).toBe('f1');
    expect(merged.nodes.get('h')?.parentId).toBe('g');
  });

  it("D2: a re-added top moved under a parent theirs removed cancels the whole group; theirs' state is kept", () => {
    const b = base();
    // Retype f1 -> section AND move it under 'c', while leaving a/b as f1's own (untouched)
    // children: a direct childOrder edit rather than withoutNode/withNode, since withoutNode
    // would cascade-remove a/b along with f1 instead of moving f1 alone.
    const nodes = new Map(b.nodes).set('f1', {
      ...b.nodes.get('f1')!,
      type: 'section',
      parentId: 'c',
    } as CrystalNode);
    const childOrder = new Map(b.childOrder);
    childOrder.set(
      'page:p1',
      (b.childOrder.get('page:p1') ?? []).filter((id) => id !== 'f1'),
    );
    childOrder.set('node:c', [...(b.childOrder.get('node:c') ?? []), 'f1']);
    const ours: CrystalDocument = { ...b, nodes, childOrder };
    const theirs = withoutNode(b, 'c');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
    ]);
    expect(patch).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('frame');
    expect(merged.nodes.get('f1')?.parentId).toBe(null);
    expect(merged.nodes.get('a')?.parentId).toBe('f1');
    expect(merged.nodes.get('b')?.parentId).toBe('f1');
  });

  it("E: ours removes a token set theirs edited a token inside; ours' removal wins", () => {
    const b = baseWithTokenSet();
    const ours: CrystalDocument = { ...b, tokenSets: [] };
    const theirs: CrystalDocument = {
      ...b,
      tokenSets: [
        {
          ...b.tokenSets[0]!,
          tokens: [
            {
              path: 'color.a',
              type: 'color',
              value: { type: 'color', source: '#fff' },
            },
          ],
        },
      ],
    };
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'token', id: 's1', resolvedWith: 'ours' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.tokenSets.some((s) => s.id === 's1')).toBe(false);
  });

  it("G: theirs moved a node off a page before removing it, the escapee survives and ours' page remove is dropped", () => {
    const b = twoPageBase();
    let theirs = withNode(
      withoutNode(b, 'q'),
      {
        id: 'q',
        type: 'rect',
        pageId: 'p1',
        parentId: null,
        attrs: { name: 'q', x: 0, y: 0, w: 10, h: 10 },
        text: null,
      },
      0,
    );
    theirs = removePage(theirs, 'p2');
    const ours = removePage(b, 'p2');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'page', id: 'q', resolvedWith: 'theirs' },
    ]);
    expect(patch.some((op) => op.op === 'page' && op.action === 'remove')).toBe(
      false,
    );
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('q')?.pageId).toBe('p1');
  });

  it("Minor 3: a page escapee ours also kept elsewhere is not reported as theirs' escapee", () => {
    const b = twoPageBase();
    const movedQ = {
      id: 'q',
      type: 'rect' as const,
      pageId: 'p1',
      parentId: null,
      attrs: { name: 'q', x: 0, y: 0, w: 10, h: 10 },
      text: null,
    };
    let ours = withNode(withoutNode(b, 'q'), movedQ, 0);
    ours = removePage(ours, 'p2');
    let theirs = withNode(withoutNode(b, 'q'), movedQ, 0);
    theirs = removePage(theirs, 'p2');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('q')?.pageId).toBe('p1');
    expect(merged.pages.some((p) => p.id === 'p2')).toBe(false);
  });

  it('Minor 5: a single removed conflict for a node touched three ways, when theirs removed it', () => {
    const initialDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
        },
      ],
    } as const;
    const changedDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: {
            textAlign: 'right',
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
        },
      ],
    } as const;
    const b = base();
    const withText = setText(
      {
        ...b,
        nodes: new Map(b.nodes).set('a', {
          ...b.nodes.get('a')!,
          type: 'text',
        }),
      },
      'a',
      initialDoc,
    );
    let ours = setAttr(withText, 'a', { x: 5 });
    ours = setText(ours, 'a', changedDoc);
    ours = withNode(
      withoutNode(ours, 'a'),
      { ...ours.nodes.get('a')!, parentId: null },
      0,
    );
    const theirs = withoutNode(withText, 'a');
    const { conflicts } = merge3(withText, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'a', resolvedWith: 'theirs' },
    ]);
  });

  it('Minor 8: a root add on a page theirs removed is dropped, not silently no-op', () => {
    const b = twoPageBase();
    const ours = withNode(b, {
      id: 'r',
      type: 'rect',
      pageId: 'p2',
      parentId: null,
      attrs: { name: 'r', x: 0, y: 0, w: 10, h: 10 },
      text: null,
    });
    const theirs = removePage(b, 'p2');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'r', resolvedWith: 'theirs' },
    ]);
    expect(patch).toEqual([]);
  });

  it('Minor 6: identical token removal on both sides is not a conflict', () => {
    const b = baseWithTokenSet();
    const ours: CrystalDocument = {
      ...b,
      tokenSets: [{ ...b.tokenSets[0]!, tokens: [] }],
    };
    const theirs: CrystalDocument = {
      ...b,
      tokenSets: [{ ...b.tokenSets[0]!, tokens: [] }],
    };
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    expect(patch).toEqual([]);
  });

  it('Minor 6: identical page rename on both sides is not a conflict', () => {
    const b = base();
    const ours: CrystalDocument = {
      ...b,
      pages: [{ id: 'p1', name: 'Renamed' }],
    };
    const theirs: CrystalDocument = {
      ...b,
      pages: [{ id: 'p1', name: 'Renamed' }],
    };
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    expect(patch).toEqual([]);
  });

  it('Minor 6: identical token-set status update on both sides is not a conflict', () => {
    const b = baseWithTokenSet();
    const ours: CrystalDocument = {
      ...b,
      tokenSets: [{ ...b.tokenSets[0]!, status: 'disabled' }],
    };
    const theirs: CrystalDocument = {
      ...b,
      tokenSets: [{ ...b.tokenSets[0]!, status: 'disabled' }],
    };
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    expect(patch).toEqual([]);
  });
  it('E1: a re-add group member placed under a node ours adds in the same patch is placeable; ours is reproduced', () => {
    const b = base();
    let ours = retype(b, 'f1', 'section');
    ours = withNode(ours, node('fN', null));
    ours = withNode(withoutNode(ours, 'a'), node('a', 'fN'));
    const theirs = b;
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('section');
    expect(merged.nodes.get('a')?.parentId).toBe('fN');
    expect(documentEquals(merged, ours)).toBe(true);
  });

  it('E2: a re-add group member placed at the root of a page ours adds in the same patch is placeable; ours is reproduced', () => {
    const b = base();
    let ours: CrystalDocument = {
      ...retype(b, 'f1', 'section'),
      pages: [...b.pages, { id: 'p3', name: 'Third' }],
    };
    ours = withNode(withoutNode(ours, 'a'), {
      ...node('a', null),
      pageId: 'p3',
    });
    const theirs = b;
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('a')).toMatchObject({
      pageId: 'p3',
      parentId: null,
    });
    expect(documentEquals(merged, ours)).toBe(true);
  });

  it("E3: a group whose member targets another group's cancelled top is cancelled too: theirs' state kept, no node lost", () => {
    const d = pageDoc([
      node('f1', null),
      node('g', 'f1'),
      node('f2', null),
      node('h', 'f2'),
      node('c', null),
    ]);
    let ours = retype(retype(d, 'f1', 'section'), 'f2', 'section');
    ours = withNode(withoutNode(ours, 'g'), node('g', 'f2'));
    ours = withNode(withoutNode(ours, 'h'), node('h', 'c'));
    const theirs = withoutNode(d, 'c');
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
      { kind: 'removed', id: 'f2', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('frame');
    expect(merged.nodes.get('f2')?.type).toBe('frame');
    expect(merged.nodes.get('g')?.parentId).toBe('f1');
    expect(merged.nodes.get('h')?.parentId).toBe('f2');
    expect(documentEquals(merged, theirs)).toBe(true);
  });

  it('E4: a group whose member targets a top cancelled because theirs moved a node into it is cancelled too; no node lost', () => {
    const d = pageDoc([
      node('f1', null),
      node('g', 'f1'),
      node('f2', null),
      node('c', null),
    ]);
    let ours = retype(retype(d, 'f1', 'section'), 'f2', 'section');
    ours = withNode(withoutNode(ours, 'g'), node('g', 'f2'));
    const theirs = withNode(withoutNode(d, 'c'), node('c', 'f2'));
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'f1', resolvedWith: 'theirs' },
      { kind: 'removed', id: 'f2', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('g')?.parentId).toBe('f1');
    expect(merged.nodes.get('c')?.parentId).toBe('f2');
    expect(documentEquals(merged, theirs)).toBe(true);
  });

  it("R15: ours' escape move lost to theirs keeps the container ours removes: the node both kept survives", () => {
    const d = pageDoc([node('fX', null), node('fY', 'fX'), node('P', 'fX')]);
    const ours = withoutNode(
      withNode(withoutNode(d, 'P'), node('P', null)),
      'fX',
    );
    const theirs = withNode(withoutNode(d, 'P'), node('P', 'fY'));
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'move', id: 'P', resolvedWith: 'theirs' },
      { kind: 'removed', id: 'fX', resolvedWith: 'theirs' },
    ]);
    expect(patch.some((op) => op.op === 'remove' && op.id === 'fX')).toBe(
      false,
    );
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('fX')).toBe(true);
    expect(merged.nodes.get('P')?.parentId).toBe('fY');
    expect(documentEquals(merged, theirs)).toBe(true);
  });

  it("R15 (page mirror): ours' escape move off a page lost to theirs keeps the page ours removes", () => {
    let d = twoPageBase();
    d = withNode(
      d,
      {
        id: 'fZ',
        type: 'frame',
        pageId: 'p2',
        parentId: null,
        attrs: { name: 'fZ', x: 0, y: 0, w: 10, h: 10 },
        text: null,
      },
      0,
    );
    const q = d.nodes.get('q')!;
    const ours = removePage(
      withNode(withoutNode(d, 'q'), { ...q, pageId: 'p1' }),
      'p2',
    );
    const theirs = withNode(withoutNode(d, 'q'), { ...q, parentId: 'fZ' });
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'move', id: 'q', resolvedWith: 'theirs' },
      { kind: 'page', id: 'p2', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('q')).toMatchObject({
      pageId: 'p2',
      parentId: 'fZ',
    });
    expect(documentEquals(merged, theirs)).toBe(true);
  });

  it('R16: a group member theirs removed is excluded from the re-add, the rest of the group lands', () => {
    const b = base();
    const ours = retype(b, 'f1', 'section');
    const theirs = withoutNode(b, 'a');
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'removed', id: 'a', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('f1')?.type).toBe('section');
    expect(childrenOf(merged, 'node:f1')).toEqual(['b']);
    expect(merged.nodes.has('a')).toBe(false);
  });
});

describe('merge3 cyclic moves', () => {
  it('reports a cycle instead of treating the move as an escape, and keeps the container and the node both sides kept', () => {
    // ours moves X out of fT under fD and removes fT; theirs moves fD under X. Placing X under
    // fD is then a cycle, so X never leaves fT: removing fT would destroy X and fD.
    const d = pageDoc([node('fT', null), node('X', 'fT'), node('fD', null)]);
    const ours = pageDoc([node('fD', null), node('X', 'fD')]);
    const theirs = pageDoc([
      node('fT', null),
      node('X', 'fT'),
      node('fD', 'X'),
    ]);
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'cycle', id: 'X', resolvedWith: 'theirs' },
      { kind: 'removed', id: 'fT', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.get('X')?.parentId).toBe('fT');
    expect(merged.nodes.get('fD')?.parentId).toBe('X');
    expect(documentEquals(merged, theirs)).toBe(true);
  });

  it('a remove that counted on the escape does not destroy a node both sides kept', () => {
    const d = pageDoc([node('fA', null), node('fB', 'fA'), node('fC', 'fA')]);
    const ours = pageDoc([
      node('fA', null),
      node('fB', 'fA'),
      node('fC', 'fB'),
    ]);
    const theirs = pageDoc([
      node('fA', null),
      node('fC', 'fA'),
      node('fB', 'fC'),
    ]);
    const { patch, conflicts } = merge3(d, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'cycle', id: 'fC', resolvedWith: 'theirs' },
    ]);
    const merged = applyPatchToModel(theirs, patch);
    expect(merged.nodes.has('fB')).toBe(true);
    expect(merged.nodes.has('fC')).toBe(true);
    expect(documentEquals(merged, theirs)).toBe(true);
  });

  it("an inversion ours makes on its own is not a cycle: ours' earlier move is part of the merged state", () => {
    // ours lifts fB to the root, then places fA under it. Against theirs' tree alone fA→fB looks
    // cyclic, but the patch has already moved fB out by the time fA moves.
    const d = pageDoc([node('fA', null), node('fB', 'fA')]);
    const ours = pageDoc([node('fB', null), node('fA', 'fB')]);
    const { patch, conflicts } = merge3(d, ours, d, { sameAttr: 'theirs' });
    expect(conflicts).toEqual([]);
    expect(documentEquals(applyPatchToModel(d, patch), ours)).toBe(true);
  });

  it('treats edits to different behavior entries of one node as one attribute conflict (v1)', () => {
    const e = (id: string, title: string) => ({
      id,
      kind: 'hover',
      title,
      enabled: true,
    });
    const b = setAttr(base(), 'a', { behavior: [e('a', 'A'), e('b', 'B')] });
    const ours = setAttr(b, 'a', { behavior: [e('a', 'A2'), e('b', 'B')] });
    const theirs = setAttr(b, 'a', { behavior: [e('a', 'A'), e('b', 'B2')] });
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'attr', id: 'a', attr: 'behavior', resolvedWith: 'theirs' },
    ]);
    expect(documentEquals(applyPatchToModel(theirs, patch), theirs)).toBe(true);
  });
});

it('merges new subtrees without walking unrelated live nodes, retaining collision and missing-parent conflicts', () => {
  const b = base();
  const ours = withNode(
    withNode(b, node('fresh', 'f1')),
    node('child', 'fresh'),
  );
  const check = (live: CrystalDocument) => {
    live = withNode(live, node('unrelated', null));
    const nodes = new Map(live.nodes);
    nodes.get = (id) => {
      if (id === 'unrelated') throw new Error('scanned unrelated live nodes');
      return live.nodes.get(id);
    };
    nodes.values = () => {
      throw new Error('scanned unrelated live nodes');
    };
    return merge3(b, ours, { ...live, nodes }, { sameAttr: 'theirs' });
  };
  expect(check(b).patch).toHaveLength(2);
  expect(check(withoutNode(b, 'f1')).conflicts[0]?.kind).toBe('removed');
  expect(check(withNode(b, node('fresh', null))).conflicts[0]?.kind).toBe(
    'id-collision',
  );
});

it('merges an unchanged move without scanning unrelated additions, but consults the live destination', () => {
  const b = withNode(base(), node('f2', null));
  const ours = applyPatchToModel(b, [
    { op: 'move', id: 'a', pageId: 'p1', parentId: 'f2', index: 0 },
  ]);
  const theirs = withNode(b, node('extra', 'f1'));
  const nodes = new Map(theirs.nodes);
  nodes.values = () => {
    throw Error('walked unrelated nodes');
  };
  const policy = { sameAttr: 'theirs' } as const;
  expect(merge3(b, ours, { ...theirs, nodes }, policy).patch).toEqual([
    expect.objectContaining({ op: 'move', id: 'a' }),
  ]);
  expect(
    merge3(b, ours, withoutNode(b, 'f2'), policy).conflicts,
  ).toContainEqual(expect.objectContaining({ kind: 'removed', id: 'a' }));
  const displaced = applyPatchToModel(b, [
    { op: 'move', id: 'a', pageId: 'p1', parentId: null, index: 0 },
  ]);
  expect(merge3(b, ours, displaced, policy).conflicts).toContainEqual(
    expect.objectContaining({ kind: 'move', id: 'a' }),
  );
});

it('removes an unchanged leaf locally, but preserves a new child and reports a concurrent edit', () => {
  const b = base();
  const ours = withoutNode(b, 'a');
  const nodes = new Map(b.nodes);
  nodes.values = () => {
    throw Error('walked unrelated nodes');
  };
  const policy = { sameAttr: 'theirs' } as const;
  expect(merge3(b, ours, { ...b, nodes }, policy).patch).toEqual([
    expect.objectContaining({ op: 'remove', id: 'a' }),
  ]);
  const child = withNode(b, node('incoming', 'a'));
  expect(merge3(b, ours, child, policy).patch).toEqual([]);
  const changed = withNode(b, {
    ...b.nodes.get('a')!,
    attrs: { name: 'edited' },
  });
  expect(merge3(b, ours, changed, policy).conflicts).toContainEqual(
    expect.objectContaining({ kind: 'removed', id: 'a', resolvedWith: 'ours' }),
  );
});
