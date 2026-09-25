import { describe, expect, it } from 'vitest';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { diff } from '../../src/diff/diff';
import { childrenOf, documentEquals, emptyDocument, withNode, withoutNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';

const node = (id: string, parentId: string | null, extra: Record<string, unknown> = {}): CrystalNode => ({
  id, type: id.startsWith('f') ? 'frame' : 'rect', pageId: 'p1', parentId, attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra }, text: null,
});

function base(): CrystalDocument {
  let doc: CrystalDocument = { ...emptyDocument(), pages: [{ id: 'p1', name: 'Home' }] };
  for (const n of [node('f1', null), node('a', 'f1'), node('b', 'f1'), node('c', null)]) doc = withNode(doc, n);
  return doc;
}

describe('diff', () => {
  it('is empty for identical documents', () => {
    expect(diff(base(), base())).toEqual([]);
  });

  it('emits set with changed attrs and unset for removed ones', () => {
    const a = base();
    const b = withNode(a, node('a', 'f1', { x: 5, fill: '#ff0000' }), 0);
    const bWithout = { ...b, nodes: new Map(b.nodes).set('a', { ...b.nodes.get('a')!, attrs: { name: 'a', x: 5, y: 0, w: 10, fill: '#ff0000' } }) };
    expect(diff(a, bWithout)).toEqual([{ op: 'set', id: 'a', attrs: { x: 5, fill: '#ff0000' }, unset: ['h'] }]);
  });

  it('emits remove only for the top of a removed subtree', () => {
    const a = base();
    const b = withoutNode(a, 'f1');
    expect(diff(a, b)).toEqual([{ op: 'remove', id: 'f1' }]);
  });

  it('emits add with the sibling index, parents first', () => {
    const a = base();
    let b = withNode(a, node('f2', null), 1);
    b = withNode(b, node('d', 'f2'));
    expect(diff(a, b)).toEqual([
      { op: 'add', node: b.nodes.get('f2'), index: 1 },
      { op: 'add', node: b.nodes.get('d'), index: 0 },
    ]);
  });

  it('emits move for a parent change and reorder for a sibling permutation', () => {
    const a = base();
    const moved = withNode(withoutNode(a, 'b'), node('b', null), 0);
    expect(diff(a, moved)).toEqual([{ op: 'move', id: 'b', pageId: 'p1', parentId: null, index: 0 }]);
    const reordered = { ...a, childOrder: new Map(a.childOrder).set('node:f1', ['b', 'a']) };
    expect(diff(a, reordered)).toEqual([{ op: 'reorder', pageId: 'p1', parentId: 'f1', order: ['b', 'a'] }]);
  });

  it('a type change is remove + add', () => {
    const a = base();
    const b = { ...a, nodes: new Map(a.nodes).set('c', { ...a.nodes.get('c')!, type: 'ellipse' as const }) };
    expect(diff(a, b).map((op) => op.op)).toEqual(['remove', 'add']);
  });

  it('diffs pages, tokens and themes', () => {
    const a = { ...base(), tokenSets: [{ id: 'core', name: 'Core', status: 'enabled' as const, tokens: [{ path: 'a', type: 'color' as const, value: { type: 'color' as const, source: '#000' } }] }] };
    const b = {
      ...a,
      pages: [...a.pages, { id: 'p2', name: 'Two' }],
      tokenSets: [{ ...a.tokenSets[0]!, name: 'Core2', tokens: [{ path: 'b', type: 'color' as const, value: { type: 'color' as const, source: '#fff' } }] }],
      themeGroups: [{ id: 'g', name: 'G', activeThemeId: null, themes: [] }],
    };
    expect(diff(a, b)).toEqual([
      { op: 'tokenSet', action: 'update', id: 'core', name: 'Core2' },
      { op: 'token', action: 'remove', setId: 'core', path: 'a' },
      { op: 'token', action: 'set', setId: 'core', token: b.tokenSets[0]!.tokens[0] },
      { op: 'themes', groups: b.themeGroups },
      { op: 'page', action: 'add', id: 'p2', name: 'Two', index: 1 },
    ]);
  });
});

describe('applyPatchToModel', () => {
  it('clamps indices, cascades removes and carries a moved subtree to the new page', () => {
    const a = { ...base(), pages: [{ id: 'p1', name: 'Home' }, { id: 'p2', name: 'Two' }] };
    const out = applyPatchToModel(a, [
      { op: 'add', node: node('z', null), index: 99 },
      { op: 'move', id: 'f1', pageId: 'p2', parentId: null, index: 0 },
      { op: 'remove', id: 'c' },
      { op: 'reorder', pageId: 'p2', parentId: 'f1', order: ['b', 'ghost'] },
    ]);
    expect(childrenOf(out, 'page:p1')).toEqual(['z']);
    expect(childrenOf(out, 'page:p2')).toEqual(['f1']);
    expect(out.nodes.get('a')?.pageId).toBe('p2');
    expect(childrenOf(out, 'node:f1')).toEqual(['b', 'a']);
    expect(out.nodes.has('c')).toBe(false);
  });

  it('applying a diff reproduces the target', () => {
    const a = base();
    let b = withNode(withoutNode(a, 'b'), node('b', null, { x: 3 }), 0);
    b = withNode(b, node('f2', 'f1'));
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  });
});
