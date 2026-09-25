import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import type { NodeId } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import {
  _moveSelection,
  moveSelection,
} from '@/features/editor/core/operations/moveSelection';

describe('moveSelection', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>;

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    graph = createStandaloneSceneGraph();
    useSceneStore.setState({ graph } as never);
  });

  it('places anchor at drop index and brackets others by DFS-relative order', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'parent' });
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'c' }, 'parent');

    const result = await _moveSelection({
      nodeIds: ['a', 'b', 'c'] as NodeId[],
      anchorId: 'b' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    // All three now live under 'target' in DFS order.
    expect(graph.getNode('a')!.parentId).toBe('target');
    expect(graph.getNode('b')!.parentId).toBe('target');
    expect(graph.getNode('c')!.parentId).toBe('target');
    expect(graph.getChildIds('target')).toEqual(['a', 'b', 'c']);
  });

  it('orders by DFS regardless of the input array order', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'parent' });
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'c' }, 'parent');

    // Caller passes selection in click order; the op must re-sort by DFS.
    const result = await _moveSelection({
      nodeIds: ['c', 'a', 'b'] as NodeId[],
      anchorId: 'b' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getChildIds('target')).toEqual(['a', 'b', 'c']);
  });

  it('reparents to root when targetParentId is null', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'parent' });
    graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'parent');
    graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'parent');

    const result = await _moveSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: null,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.parentId).toBeNull();
    expect(graph.getNode('b')!.parentId).toBeNull();
  });

  it('preserves world position when reparenting', async () => {
    // Parent at (100, 200); child has local (50, 50) → world (150, 250).
    graph.addNode({
      ...createTestNode('frame'),
      id: 'parent',
      components: {
        ...createTestNode('frame').components,
        transform: { x: 100, y: 200, width: 500, height: 500, rotation: 0 },
      },
    });
    graph.addNode(
      {
        ...createTestNode('rect'),
        id: 'a',
        components: {
          ...createTestNode('rect').components,
          transform: { x: 50, y: 50, width: 10, height: 10, rotation: 0 },
        },
      },
      'parent',
    );

    const result = await _moveSelection({
      nodeIds: ['a'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: null,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    // World position preserved → new local (150, 250) at root.
    const node = graph.getNode('a')!;
    expect(node.parentId).toBeNull();
    expect(node.components.transform.x).toBe(150);
    expect(node.components.transform.y).toBe(250);
  });

  it('returns error when anchorId is not in nodeIds', async () => {
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    graph.addNode({ ...createTestNode('rect'), id: 'b' });

    const result = await _moveSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      anchorId: 'ghost' as NodeId,
      targetParentId: null,
      dropIndex: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error!.code).toBe('move-failed');
    }
  });

  it('no-ops when nodeIds is empty', async () => {
    const result = await _moveSelection({
      nodeIds: [] as NodeId[],
      anchorId: 'anything' as NodeId,
      targetParentId: null,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
  });

  it('supports a single-id selection (anchor === only id)', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    graph.addNode({ ...createTestNode('rect'), id: 'solo' });

    const result = await _moveSelection({
      nodeIds: ['solo'] as NodeId[],
      anchorId: 'solo' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('solo')!.parentId).toBe('target');
  });

  it('public moveSelection wraps in doc.atomic', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    graph.addNode({ ...createTestNode('rect'), id: 'b' });

    const result = await moveSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.parentId).toBe('target');
    expect(graph.getNode('b')!.parentId).toBe('target');
  });

  it('settles both current Flex islands after a multi-layer reparent', async () => {
    const currentFlex = {
      mode: 'flex' as const,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 5 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      strokesIncludedInLayout: true,
    };
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 65, height: 30, rotation: 0 },
        children: { clipContent: false, flexLayout: currentFlex },
      }),
      id: 'source',
    });
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 100, y: 0, width: 20, height: 20, rotation: 0 },
        children: { clipContent: false, flexLayout: currentFlex },
      }),
      id: 'target',
    });
    for (const [index, id] of ['a', 'b'].entries()) {
      graph.addNode(
        {
          ...createTestNode('rect', {
            transform: {
              x: 10 + index * 25,
              y: 10,
              width: 20,
              height: 10,
              rotation: 0,
            },
            layoutChild: {
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              participation: 'flow',
              bounds: { horizontal: {}, vertical: {} },
            },
          }),
          id,
        },
        'source',
      );
    }

    const result = await _moveSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('target')?.components.transform).toMatchObject({
      width: 65,
      height: 30,
    });
    expect(graph.getNode('a')?.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(graph.getNode('b')?.components.transform).toMatchObject({
      x: 35,
      y: 10,
    });
  });

  it('prunes a group left empty when its children are reparented OUT (cascading)', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    graph.addNode({ ...createTestNode('group'), id: 'outer' });
    graph.addNode({ ...createTestNode('group'), id: 'inner' }, 'outer');
    graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'inner');
    graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'inner');

    // Move BOTH of inner's children out to `target` → inner empties → removed,
    // which empties outer → removed too.
    const result = await _moveSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('a')!.parentId).toBe('target');
    expect(graph.getNode('b')!.parentId).toBe('target');
    expect(graph.getNode('inner')).toBeUndefined();
    expect(graph.getNode('outer')).toBeUndefined();
  });

  it('reorders a run inside its OWN parent as one contiguous block', async () => {
    // Ascending sys:index; the Layers panel reads this bottom-to-top.
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      graph.addNode({ ...createTestNode('rect'), id });
    }

    // Drag a + b up and drop them directly below `d` — i.e. into the slot
    // between c and d, which is index 3 of the pre-move sibling list.
    const result = await _moveSelection({
      nodeIds: ['a', 'b'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: null,
      dropIndex: 3,
    });

    expect(result.ok).toBe(true);
    expect(graph.getChildIds(null)).toEqual(['c', 'a', 'b', 'd', 'e']);
  });

  it('reorders a run to the very bottom of its own parent', async () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      graph.addNode({ ...createTestNode('rect'), id });
    }

    const result = await _moveSelection({
      nodeIds: ['c', 'd'] as NodeId[],
      anchorId: 'c' as NodeId,
      targetParentId: null,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getChildIds(null)).toEqual(['c', 'd', 'a', 'b']);
  });

  it('keeps a group when only SOME children are reparented out', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'target' });
    graph.addNode({ ...createTestNode('group'), id: 'grp' });
    graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'grp');
    graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'grp');

    const result = await _moveSelection({
      nodeIds: ['a'] as NodeId[],
      anchorId: 'a' as NodeId,
      targetParentId: 'target' as NodeId,
      dropIndex: 0,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('grp')).toBeDefined();
    expect(graph.getChildIds('grp')).toEqual(['b']);
  });
});
