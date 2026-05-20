import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { moveMultiSelection } from '@/features/editor/core/operations/moveMultiSelection';

describe('moveMultiSelection', () => {
  it('places anchor at drop index and brackets others by DFS-relative order', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'parent' });
    g.addNode({ ...createNode('frame'), id: 'target' });
    g.addNode({ ...createNode('rect'), id: 'a' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'b' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'c' }, 'parent');

    const result = moveMultiSelection(g, ['a', 'b', 'c'], 'b', 'target', 0);

    // before=['a'], anchor='b', after=['c'] → contiguous run starting at 0.
    expect(result.get('a')).toEqual({ parentId: 'target', index: 0 });
    expect(result.get('b')).toEqual({ parentId: 'target', index: 1 });
    expect(result.get('c')).toEqual({ parentId: 'target', index: 2 });
  });

  it('orders by DFS regardless of the input array order', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'parent' });
    g.addNode({ ...createNode('frame'), id: 'target' });
    g.addNode({ ...createNode('rect'), id: 'a' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'b' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'c' }, 'parent');

    // Caller passes selection in click order; the op must re-sort by DFS.
    const result = moveMultiSelection(g, ['c', 'a', 'b'], 'b', 'target', 5);

    expect(result.get('a')).toEqual({ parentId: 'target', index: 5 });
    expect(result.get('b')).toEqual({ parentId: 'target', index: 6 });
    expect(result.get('c')).toEqual({ parentId: 'target', index: 7 });
  });

  it('respects DFS nesting (descendants follow their parent in the run)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'parent' });
    g.addNode({ ...createNode('frame'), id: 'target' });
    g.addNode({ ...createNode('frame'), id: 'sub' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'subChild' }, 'sub');
    g.addNode({ ...createNode('rect'), id: 'tail' }, 'parent');

    // DFS over selection: sub → subChild → tail.
    // Anchor at subChild → before=[sub], after=[tail], cursor at dropIndex=2.
    const result = moveMultiSelection(
      g,
      ['sub', 'subChild', 'tail'],
      'subChild',
      'target',
      2,
    );

    expect(result.get('sub')).toEqual({ parentId: 'target', index: 2 });
    expect(result.get('subChild')).toEqual({ parentId: 'target', index: 3 });
    expect(result.get('tail')).toEqual({ parentId: 'target', index: 4 });
  });

  it('handles anchor at the start of the DFS sequence', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'parent' });
    g.addNode({ ...createNode('rect'), id: 'a' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'b' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'c' }, 'parent');

    const result = moveMultiSelection(g, ['a', 'b', 'c'], 'a', null, 0);

    // before=[], anchor='a', after=['b','c'] → 0,1,2.
    expect(result.get('a')).toEqual({ parentId: null, index: 0 });
    expect(result.get('b')).toEqual({ parentId: null, index: 1 });
    expect(result.get('c')).toEqual({ parentId: null, index: 2 });
  });

  it('handles anchor at the end of the DFS sequence', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'parent' });
    g.addNode({ ...createNode('rect'), id: 'a' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'b' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'c' }, 'parent');

    const result = moveMultiSelection(g, ['a', 'b', 'c'], 'c', null, 3);

    // before=['a','b'], anchor='c', after=[] → 3,4,5.
    expect(result.get('a')).toEqual({ parentId: null, index: 3 });
    expect(result.get('b')).toEqual({ parentId: null, index: 4 });
    expect(result.get('c')).toEqual({ parentId: null, index: 5 });
  });

  it('returns an empty map when the anchor is not in the selection', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('rect'), id: 'a' });
    g.addNode({ ...createNode('rect'), id: 'b' });

    const result = moveMultiSelection(g, ['a', 'b'], 'ghost', null, 0);
    expect(result.size).toBe(0);
  });

  it('returns an empty map when ids is empty', () => {
    const g = createStandaloneSceneGraph();
    const result = moveMultiSelection(g, [], 'anything', null, 0);
    expect(result.size).toBe(0);
  });

  it('supports a single-id selection (anchor === only id)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'target' });
    g.addNode({ ...createNode('rect'), id: 'solo' });

    const result = moveMultiSelection(g, ['solo'], 'solo', 'target', 0);

    expect(result.size).toBe(1);
    expect(result.get('solo')).toEqual({ parentId: 'target', index: 0 });
  });
});
