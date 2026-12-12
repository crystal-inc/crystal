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

  it('prunes a group left empty by the move', async () => {
    graph.addNode({ ...createTestNode('group'), id: 'group' });
    graph.addNode({ ...createTestNode('rect'), id: 'only' }, 'group');

    await _moveNode({ nodeId: 'only' as NodeId, newParentId: null });

    expect(graph.getNode('group')).toBeUndefined();
    expect(graph.getNode('only')!.parentId).toBeNull();
  });
});
