import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import type { NodeId } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { _moveNode } from '@/features/editor/core/operations/moveNode';
import { _moveSelection } from '@/features/editor/core/operations/moveSelection';

/**
 * `moveNode` is what plugins and `WorkspaceActions.moveNode` reach. It runs the
 * same reparent follow-ups as a Layers or canvas drag (`settleAfterReparent`).
 */
describe('moveNode follow-ups', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>;

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    graph = createStandaloneSceneGraph();
    useSceneStore.setState({ graph } as never);
  });

  it('lets a section placed over siblings absorb them', async () => {
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 1000, height: 1000 },
      }),
      id: 'holder',
    });
    graph.addNode(
      {
        ...createTestNode('section', {
          transform: { x: 100, y: 100, width: 400, height: 400 },
        }),
        id: 'section',
      },
      'holder',
    );
    graph.addNode({
      ...createTestNode('rect', {
        transform: { x: 150, y: 150, width: 50, height: 50 },
      }),
      id: 'rect',
    });

    const result = await _moveNode({
      nodeId: 'section' as NodeId,
      newParentId: null,
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('section')!.parentId).toBeNull();
    expect(graph.getNode('rect')!.parentId).toBe('section');
  });

  it.each([
    { sectionLast: false, index: 0 },
    { sectionLast: false, index: 1 },
    { sectionLast: true, index: undefined },
  ])(
    'leaves overlapping siblings alone when the section stays in its slot (%j)',
    async ({ sectionLast, index }) => {
      const section = createTestNode('section', {
        transform: { x: 0, y: 0, width: 300, height: 300 },
      });
      const rect = createTestNode('rect', {
        transform: { x: 35, y: 35, width: 25, height: 25 },
      });
      const roots = sectionLast ? [rect, section] : [section, rect];
      for (const root of roots) graph.addNode(root, null);

      const result = await _moveNode({
        nodeId: section.id,
        newParentId: null,
        index,
      });

      expect(result.ok).toBe(true);
      expect(graph.getChildIds(null)).toEqual(roots.map((root) => root.id));
      expect(graph.getNode(rect.id)?.parentId).toBeNull();
    },
  );

  it('lets a section reordered to a new slot absorb its overlapping siblings', async () => {
    const section = createTestNode('section', {
      transform: { x: 0, y: 0, width: 300, height: 300 },
    });
    const rect = createTestNode('rect', {
      transform: { x: 35, y: 35, width: 25, height: 25 },
    });
    graph.addNode(section, null);
    graph.addNode(rect, null);

    const result = await _moveNode({ nodeId: section.id, newParentId: null });

    expect(result.ok).toBe(true);
    expect(graph.getNode(rect.id)?.parentId).toBe(section.id);
  });

  it('lets every section moved together absorb, but never a layer moved with it', async () => {
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 2000, height: 1000 },
      }),
      id: 'holder',
    });
    const add = (
      type: 'section' | 'rect',
      id: string,
      x: number,
      size: number,
      parentId?: string,
    ) =>
      graph.addNode(
        {
          ...createTestNode(type, {
            transform: { x, y: 100, width: size, height: size },
          }),
          id,
        },
        parentId,
      );
    // Inside the frame: two sections and a rectangle over the first one.
    add('section', 'secA', 100, 400, 'holder');
    add('section', 'secB', 1000, 400, 'holder');
    add('rect', 'carried', 150, 50, 'holder');
    // On the page, where the sections arrive.
    add('rect', 'stillA', 150, 50);
    add('rect', 'stillB', 1050, 50);

    await _moveSelection({
      nodeIds: ['carried', 'secA', 'secB'],
      anchorId: 'carried',
      targetParentId: null,
      dropIndex: graph.getChildIds(null).length,
    });

    expect(graph.getNode('stillA')!.parentId).toBe('secA');
    expect(graph.getNode('stillB')!.parentId).toBe('secB');
    expect(graph.getNode('carried')!.parentId).toBeNull();
  });

  it.each([
    { dropIndex: 2, siblingParent: null },
    { dropIndex: 3, siblingParent: 'section' },
  ])(
    'absorbs overlapping siblings only when a selected run changes placement (%j)',
    async ({ dropIndex, siblingParent }) => {
      graph.addNode({
        ...createTestNode('section', {
          transform: { x: 0, y: 0, width: 300, height: 300 },
        }),
        id: 'section',
      });
      for (const id of ['carried', 'sibling']) {
        graph.addNode({
          ...createTestNode('rect', {
            transform: { x: 35, y: 35, width: 25, height: 25 },
          }),
          id,
        });
      }

      const result = await _moveSelection({
        nodeIds: ['section', 'carried'],
        anchorId: 'section',
        targetParentId: null,
        dropIndex,
      });

      expect(result.ok).toBe(true);
      expect(graph.getRootIds()).toEqual(
        siblingParent
          ? ['section', 'carried']
          : ['section', 'carried', 'sibling'],
      );
      expect(graph.getNode('sibling')?.parentId).toBe(siblingParent);
    },
  );

  it('prunes a group left empty by the move', async () => {
    graph.addNode({ ...createTestNode('group'), id: 'group' });
    graph.addNode({ ...createTestNode('rect'), id: 'only' }, 'group');

    await _moveNode({ nodeId: 'only' as NodeId, newParentId: null });

    expect(graph.getNode('group')).toBeUndefined();
    expect(graph.getNode('only')!.parentId).toBeNull();
  });
});
