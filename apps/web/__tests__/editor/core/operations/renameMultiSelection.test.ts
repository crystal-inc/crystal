import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { renameMultiSelection } from '@/features/editor/core/operations/renameMultiSelection';

describe('renameMultiSelection', () => {
  it('expands %n in DFS order', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('rect'), id: 'a' });
    g.addNode({ ...createNode('rect'), id: 'b' });
    g.addNode({ ...createNode('rect'), id: 'c' });

    // Selection order intentionally not in DFS order — operation must
    // re-sort by tree order before applying the index.
    const map = renameMultiSelection(g, ['c', 'a', 'b'], 'Card %n of 3');

    expect(map.get('a')).toBe('Card 1 of 3');
    expect(map.get('b')).toBe('Card 2 of 3');
    expect(map.get('c')).toBe('Card 3 of 3');
  });

  it('appends auto-suffix when the pattern has no %n', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('rect'), id: 'a' });
    g.addNode({ ...createNode('rect'), id: 'b' });

    const map = renameMultiSelection(g, ['a', 'b'], 'Card');

    expect(map.get('a')).toBe('Card 1');
    expect(map.get('b')).toBe('Card 2');
  });

  it('replaces every occurrence of %n (multi-token pattern)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('rect'), id: 'a' });
    g.addNode({ ...createNode('rect'), id: 'b' });

    const map = renameMultiSelection(g, ['a', 'b'], 'Row %n / Slot %n');

    expect(map.get('a')).toBe('Row 1 / Slot 1');
    expect(map.get('b')).toBe('Row 2 / Slot 2');
  });

  it('orders descendants under their parent (true DFS, not BFS)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('frame'), id: 'parent' });
    g.addNode({ ...createNode('rect'), id: 'child-a' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'child-b' }, 'parent');
    g.addNode({ ...createNode('rect'), id: 'root-r' });

    const map = renameMultiSelection(
      g,
      ['root-r', 'child-b', 'parent', 'child-a'],
      'N %n',
    );

    // DFS: parent → child-a → child-b → root-r (depending on root ordering).
    // Because both parent and root-r live at root and 'parent' was added first,
    // the order is: parent, child-a, child-b, root-r.
    expect(map.get('parent')).toBe('N 1');
    expect(map.get('child-a')).toBe('N 2');
    expect(map.get('child-b')).toBe('N 3');
    expect(map.get('root-r')).toBe('N 4');
  });

  it('returns an empty map when ids is empty', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('rect'), id: 'a' });

    const map = renameMultiSelection(g, [], 'Whatever %n');
    expect(map.size).toBe(0);
  });

  it('skips ids that are not in the graph', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createNode('rect'), id: 'a' });

    const map = renameMultiSelection(g, ['a', 'ghost'], 'Card %n');
    expect(map.size).toBe(1);
    expect(map.get('a')).toBe('Card 1');
    expect(map.has('ghost')).toBe(false);
  });
});
