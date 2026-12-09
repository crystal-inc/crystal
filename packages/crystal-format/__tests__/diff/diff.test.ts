import { describe, expect, it } from 'vitest';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { diff } from '../../src/diff/diff';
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

describe('diff', () => {
  it('is empty for identical documents', () => {
    expect(diff(base(), base())).toEqual([]);
  });

  it('emits set with changed attrs and unset for removed ones', () => {
    const a = base();
    const b = withNode(a, node('a', 'f1', { x: 5, fill: '#ff0000' }), 0);
    const bWithout = {
      ...b,
      nodes: new Map(b.nodes).set('a', {
        ...b.nodes.get('a')!,
        attrs: { name: 'a', x: 5, y: 0, w: 10, fill: '#ff0000' },
      }),
    };
    expect(diff(a, bWithout)).toEqual([
      { op: 'set', id: 'a', attrs: { x: 5, fill: '#ff0000' }, unset: ['h'] },
    ]);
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
    expect(diff(a, moved)).toEqual([
      { op: 'move', id: 'b', pageId: 'p1', parentId: null, index: 0 },
    ]);
    const reordered = {
      ...a,
      childOrder: new Map(a.childOrder).set('node:f1', ['b', 'a']),
    };
    expect(diff(a, reordered)).toEqual([
      { op: 'reorder', pageId: 'p1', parentId: 'f1', order: ['b', 'a'] },
    ]);
  });

  it('a type change is remove + add', () => {
    const a = base();
    const b = {
      ...a,
      nodes: new Map(a.nodes).set('c', {
        ...a.nodes.get('c')!,
        type: 'ellipse' as const,
      }),
    };
    expect(diff(a, b).map((op) => op.op)).toEqual(['remove', 'add']);
  });

  it('diffs pages, tokens and themes', () => {
    const a = {
      ...base(),
      tokenSets: [
        {
          id: 'core',
          name: 'Core',
          status: 'enabled' as const,
          tokens: [
            {
              path: 'a',
              type: 'color' as const,
              value: { type: 'color' as const, source: '#000' },
            },
          ],
        },
      ],
    };
    const b = {
      ...a,
      pages: [...a.pages, { id: 'p2', name: 'Two' }],
      tokenSets: [
        {
          ...a.tokenSets[0]!,
          name: 'Core2',
          tokens: [
            {
              path: 'b',
              type: 'color' as const,
              value: { type: 'color' as const, source: '#fff' },
            },
          ],
        },
      ],
      themeGroups: [{ id: 'g', name: 'G', activeThemeId: null, themes: [] }],
    };
    expect(diff(a, b)).toEqual([
      { op: 'tokenSet', action: 'update', id: 'core', name: 'Core2' },
      { op: 'token', action: 'remove', setId: 'core', path: 'a' },
      {
        op: 'token',
        action: 'set',
        setId: 'core',
        token: b.tokenSets[0]!.tokens[0],
      },
      { op: 'themes', groups: b.themeGroups },
      { op: 'page', action: 'add', id: 'p2', name: 'Two', index: 1 },
    ]);
  });
});

describe('applyPatchToModel', () => {
  it('clamps indices, cascades removes and carries a moved subtree to the new page', () => {
    const a = {
      ...base(),
      pages: [
        { id: 'p1', name: 'Home' },
        { id: 'p2', name: 'Two' },
      ],
    };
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

// Ruling A's new documented op order: removes of re-added tops (step 4), then unified
// add/move placement in pre-order of `b` (step 5), then removes of gone tops (step 6).
describe('op order: unwrapping and nested removes', () => {
  function chain(): CrystalDocument {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    for (const n of [node('g', null), node('q', 'g'), node('p', 'q')])
      doc = withNode(doc, n);
    return doc;
  }

  it('finding 1: a fully-vanished three-level chain emits exactly one top-level remove', () => {
    const a = chain();
    const b: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    expect(diff(a, b)).toEqual([{ op: 'remove', id: 'g' }]);
  });

  it('unwrapping a container moves the escaping child before removing the wrapper (no add)', () => {
    const a = chain();
    const removed = withoutNode(a, 'g'); // cascades: g, q and p are all gone from `removed`
    const qAtRoot: CrystalNode = { ...a.nodes.get('q')!, parentId: null };
    const pUnderQ: CrystalNode = { ...a.nodes.get('p')! };
    const b = withNode(withNode(removed, qAtRoot), pUnderQ);
    expect(diff(a, b)).toEqual([
      { op: 'move', id: 'q', pageId: 'p1', parentId: null, index: 0 },
      { op: 'remove', id: 'g' },
    ]);
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  });

  it('unwrapping a container while its child is also deleted removes both tops independently', () => {
    const a = chain();
    const removed = withoutNode(a, 'g'); // cascades: g, q and p are all gone from `removed`
    const qAtRoot: CrystalNode = { ...a.nodes.get('q')!, parentId: null };
    const b = withNode(removed, qAtRoot); // q comes back at root; p is not re-added at all
    expect(diff(a, b)).toEqual([
      { op: 'move', id: 'q', pageId: 'p1', parentId: null, index: 0 },
      { op: 'remove', id: 'g' },
      { op: 'remove', id: 'p' },
    ]);
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  });
});

describe('finding 4: token set reordering', () => {
  it('emits one reorder op when two sets swap, and applying it reproduces the target', () => {
    const setA = { id: 'a', name: 'A', status: 'enabled' as const, tokens: [] };
    const setB = { id: 'b', name: 'B', status: 'enabled' as const, tokens: [] };
    const before: CrystalDocument = {
      ...emptyDocument(),
      tokenSets: [setA, setB],
    };
    const after: CrystalDocument = { ...before, tokenSets: [setB, setA] };
    const patch = diff(before, after);
    expect(patch).toEqual([
      { op: 'tokenSet', action: 'reorder', order: ['b', 'a'] },
    ]);
    expect(documentEquals(applyPatchToModel(before, patch), after)).toBe(true);
  });

  it('does not reorder when an add/remove changes the set alongside unrelated survivors', () => {
    const setA = { id: 'a', name: 'A', status: 'enabled' as const, tokens: [] };
    const setB = { id: 'b', name: 'B', status: 'enabled' as const, tokens: [] };
    const setC = { id: 'c', name: 'C', status: 'enabled' as const, tokens: [] };
    const before: CrystalDocument = {
      ...emptyDocument(),
      tokenSets: [setA, setB],
    };
    const after: CrystalDocument = { ...before, tokenSets: [setA, setC, setB] };
    const patch = diff(before, after);
    expect(
      patch.some((op) => op.op === 'tokenSet' && op.action === 'reorder'),
    ).toBe(false);
    expect(documentEquals(applyPatchToModel(before, patch), after)).toBe(true);
  });
});

// Finding 6: pin the two counterexamples the property test shrunk to as deterministic
// regressions, so a future change to `diff` cannot silently reopen either bug.
describe('finding 6: pinned regressions from the two-document property invariant', () => {
  it('a node escaping a re-typed ancestor keeps its identity', () => {
    const a: CrystalDocument = {
      ...emptyDocument(),
      baseFontSize: 14,
      pages: [{ id: 'p0', name: '' }],
      nodes: new Map<string, CrystalNode>([
        [
          'a',
          {
            id: 'a',
            type: 'frame',
            pageId: 'p0',
            parentId: null,
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: null,
          },
        ],
        [
          'e',
          {
            id: 'e',
            type: 'line',
            pageId: 'p0',
            parentId: 'a',
            attrs: {
              name: '',
              x: 0,
              y: 0,
              w: 0,
              h: 0,
              opacity: 0,
              points: [
                [0, 0],
                [0, 0],
              ],
            },
            text: null,
          },
        ],
      ]),
      childOrder: new Map([
        ['page:p0', ['a']],
        ['node:a', ['e']],
      ]),
    };
    const b: CrystalDocument = {
      ...emptyDocument(),
      baseFontSize: 14,
      pages: [{ id: 'p0', name: '' }],
      nodes: new Map<string, CrystalNode>([
        [
          'a',
          {
            id: 'a',
            type: 'star',
            pageId: 'p0',
            parentId: null,
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: null,
          },
        ],
        [
          'e',
          {
            id: 'e',
            type: 'line',
            pageId: 'p0',
            parentId: null,
            attrs: {
              name: '',
              x: 0,
              y: 0,
              w: 0,
              h: 0,
              opacity: 0,
              points: [
                [0, 0],
                [0, 0],
              ],
            },
            text: null,
          },
        ],
      ]),
      childOrder: new Map([['page:p0', ['a', 'e']]]),
    };
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  });

  it('a repurposed id whose only removal path was its own page vanishing still frees its slot', () => {
    const a: CrystalDocument = {
      ...emptyDocument(),
      baseFontSize: 14,
      pages: [
        { id: 'p0', name: '' },
        { id: 'p1', name: '' },
      ],
      nodes: new Map<string, CrystalNode>([
        [
          'v',
          {
            id: 'v',
            type: 'frame',
            pageId: 'p1',
            parentId: null,
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: null,
          },
        ],
        [
          'y',
          {
            id: 'y',
            type: 'frame',
            pageId: 'p1',
            parentId: 'v',
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: null,
          },
        ],
        [
          'vf',
          {
            id: 'vf',
            type: 'frame',
            pageId: 'p1',
            parentId: 'v',
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: null,
          },
        ],
      ]),
      childOrder: new Map([
        ['page:p1', ['v']],
        ['node:v', ['y', 'vf']],
      ]),
    };
    const b: CrystalDocument = {
      ...emptyDocument(),
      baseFontSize: 14,
      pages: [{ id: 'p0', name: '' }],
      nodes: new Map<string, CrystalNode>([
        [
          'a',
          {
            id: 'a',
            type: 'frame',
            pageId: 'p0',
            parentId: null,
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: null,
          },
        ],
        [
          'v',
          {
            id: 'v',
            type: 'text',
            pageId: 'p0',
            parentId: 'a',
            attrs: { name: '', x: 0, y: 0, w: 0, h: 0, opacity: 0 },
            text: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  attrs: {
                    textAlign: 'left',
                    paragraphSpacing: 0,
                    paragraphIndent: 0,
                  },
                },
              ],
            },
          },
        ],
      ]),
      childOrder: new Map([
        ['page:p0', ['a']],
        ['node:a', ['v']],
      ]),
    };
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  });
});

// Critical 1 (re-review): a node from OUTSIDE a re-added subtree that gets moved to become a
// child of a re-added node in `b` must get a plain `move`, never an `add` — its old copy in
// `a` was never touched by the re-added top's cascade, so an `add` would race a stale id that
// `applyPatchToModel` silently no-ops against.
describe('critical: an outside node moved under a re-added node', () => {
  const rect = (
    id: string,
    pageId: string,
    parentId: string | null,
  ): CrystalNode => ({
    id,
    type: 'rect',
    pageId,
    parentId,
    attrs: { name: id, x: 0, y: 0, w: 10, h: 10 },
    text: null,
  });

  it('probe A: a plain root node moved under a re-typed root gets a move, not a dropped add', () => {
    const a: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
      nodes: new Map<string, CrystalNode>([
        ['t', { ...rect('t', 'p1', null), type: 'frame' }],
        ['x', rect('x', 'p1', null)],
      ]),
      childOrder: new Map([['page:p1', ['t', 'x']]]),
    };
    const b: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
      nodes: new Map<string, CrystalNode>([
        ['t', { ...rect('t', 'p1', null), type: 'star' }],
        ['x', rect('x', 'p1', 't')],
      ]),
      childOrder: new Map([
        ['page:p1', ['t']],
        ['node:t', ['x']],
      ]),
    };
    const patch = diff(a, b);
    expect(patch.some((op) => op.op === 'move' && op.id === 'x')).toBe(true);
    expect(patch.some((op) => op.op === 'add' && op.node.id === 'x')).toBe(
      false,
    );
    expect(documentEquals(applyPatchToModel(a, patch), b)).toBe(true);
  });

  it('probe C: an outside node moved under a node that escaped a re-typed ancestor', () => {
    const a: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
      nodes: new Map<string, CrystalNode>([
        ['t', { ...rect('t', 'p1', null), type: 'frame' }],
        ['e', rect('e', 'p1', 't')],
        ['x', rect('x', 'p1', null)],
      ]),
      childOrder: new Map([
        ['page:p1', ['t', 'x']],
        ['node:t', ['e']],
      ]),
    };
    const b: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
      nodes: new Map<string, CrystalNode>([
        ['t', { ...rect('t', 'p1', null), type: 'star' }],
        ['e', rect('e', 'p1', null)], // escaped from under t
        ['x', rect('x', 'p1', 'e')], // outside node, now placed under the escapee
      ]),
      childOrder: new Map([
        ['page:p1', ['t', 'e']],
        ['node:e', ['x']],
      ]),
    };
    const patch = diff(a, b);
    expect(patch.some((op) => op.op === 'move' && op.id === 'x')).toBe(true);
    expect(patch.some((op) => op.op === 'add' && op.node.id === 'x')).toBe(
      false,
    );
    expect(documentEquals(applyPatchToModel(a, patch), b)).toBe(true);
  });
});

// Minor 2 (re-review): a node under a root whose whole PAGE is gone must not get its own
// redundant `remove` — the page-remove cascade already destroys it.
describe('minor: a node under a page-gone root is not redundantly removed', () => {
  it('emits exactly the page remove, no separate node removes', () => {
    const a: CrystalDocument = {
      ...emptyDocument(),
      pages: [
        { id: 'p0', name: 'Home' },
        { id: 'p1', name: 'Gone' },
      ],
      nodes: new Map<string, CrystalNode>([
        [
          'r',
          {
            id: 'r',
            type: 'frame',
            pageId: 'p1',
            parentId: null,
            attrs: { name: 'r', x: 0, y: 0, w: 10, h: 10 },
            text: null,
          },
        ],
        [
          'c',
          {
            id: 'c',
            type: 'rect',
            pageId: 'p1',
            parentId: 'r',
            attrs: { name: 'c', x: 0, y: 0, w: 10, h: 10 },
            text: null,
          },
        ],
      ]),
      childOrder: new Map([
        ['page:p1', ['r']],
        ['node:r', ['c']],
      ]),
    };
    const b: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p0', name: 'Home' }],
    };
    const patch = diff(a, b);
    expect(patch).toEqual([{ op: 'page', action: 'remove', id: 'p1' }]);
    expect(documentEquals(applyPatchToModel(a, patch), b)).toBe(true);
  });
});
