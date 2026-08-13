import { nodeSceneTargets } from '@repo/engine/scene';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getWorldTransform } from '@repo/engine/geometry';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';
import { wrapInContainerFromSelection } from '@/features/editor/core/operations/interactive/wrapInContainerFromSelection';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
  useSelectionStore.setState({ selection: createSceneSelection() });
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
  useSelectionStore.setState({ selection: createSceneSelection() });
});

describe('wrapInContainer (canonical)', () => {
  it('wraps two siblings into a new frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const a = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    const b = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const wrap = await wrapInContainer({
      nodeIds: [a.data!.nodeId, b.data!.nodeId],
    });

    expect(wrap.ok).toBe(true);
    expect(wrap.data?.containerId).toBeDefined();
    expect(page.sceneGraph.getChildIds(wrap.data!.containerId)).toEqual(
      expect.arrayContaining([a.data!.nodeId, b.data!.nodeId]),
    );
  });

  it('returns error when nodeIds is empty', async () => {
    await renderWithDoc(<div />);
    const result = await wrapInContainer({ nodeIds: [] });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('wrap-failed');
  });

  it('wrapper frame is a root child when wrapping root nodes', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const a = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const wrap = await wrapInContainer({ nodeIds: [a.data!.nodeId] });

    expect(wrap.ok).toBe(true);
    expect(page.sceneGraph.getRootIds()).toContain(wrap.data!.containerId);
  });

  it('wrapInContainerFromSelection("group") wraps a CROSS-PARENT selection at root, world preserved, one undo entry', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    useSceneStore.setState({ graph } as never);

    // Two frames at root, each holding one rect (a cross-parent selection).
    const frameA = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 10, y: 10, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const frameB = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 300, y: 10, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const a = await insertNode({
      parentId: frameA.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    const b = await insertNode({
      parentId: frameB.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const worldA = getWorldTransform(graph, a.data!.nodeId);
    const worldB = getWorldTransform(graph, b.data!.nodeId);

    useSelectionStore.setState({
      selection: createSceneSelection(
        nodeSceneTargets([a.data!.nodeId, b.data!.nodeId]),
      ),
    });
    const undoBefore = doc.undo.undoStackLength;

    await wrapInContainerFromSelection('group');

    // A new group was selected — read it back from the selection store.
    const groupId = [
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ][0]!;
    const group = graph.getNode(groupId)!;
    expect(group.type).toBe('group');
    expect(group.parentId).toBeNull(); // common ancestor of disjoint subtrees = root

    // Both rects reparented into the group…
    expect(graph.getChildIds(groupId)).toEqual(
      expect.arrayContaining([a.data!.nodeId, b.data!.nodeId]),
    );
    // …with their on-screen positions preserved.
    expect(getWorldTransform(graph, a.data!.nodeId)).toMatchObject({
      x: worldA.x,
      y: worldA.y,
    });
    expect(getWorldTransform(graph, b.data!.nodeId)).toMatchObject({
      x: worldB.x,
      y: worldB.y,
    });

    // Exactly one undo entry for the whole wrap.
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });
});
