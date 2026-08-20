import { describe, expect, it, vi } from 'vitest';
import {
  createInstanceNode,
  hasComponent,
  type PathVertex,
} from '@repo/engine/nodes';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import {
  handleBooleanOp,
  handleDelete,
  handleEnterEditing,
  handleFlatten,
} from '../../src/shortcuts/actions';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { selectedNodeIds } from '../../src/selection/projectSceneSelection';
import {
  nodeIdsFromTargets,
  nodeSelection,
  targetSelection,
} from '../_sceneSelection';

function sceneWithUsedVariant() {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
  });
  graph.addNode(set);
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  graph.addNode(variant, set.id);
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
  });
  const child = createTestNode('rect');
  graph.addNode(child, variant.id);
  const instance = createInstanceNode({
    transform: { x: 250, y: 0, width: 100, height: 100, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  graph.addNode(instance);
  return { graph, set, variant, child, instance };
}

function deleteContext(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
  options: {
    rejectCommit?: boolean;
    beforeAction?: () => void;
    selection?: ReturnType<typeof targetSelection>;
  } = {},
) {
  const commitLabels: string[] = [];
  const clearedLocks: string[] = [];
  const state = {
    getSelection: () => options.selection ?? nodeSelection(selectedIds),
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => createTestComponentIndex(graph),
    removeNode: (id: string) => graph.removeNode(id),
    clearLock: (id: string) => clearedLocks.push(id),
    deselect: (
      target: Parameters<SharedEngineContext['state']['deselect']>[0],
    ) => target.kind === 'node' && selectedIds.delete(target.nodeId),
    clearSelection: () => selectedIds.clear(),
    commit: async (
      label: string,
      action: (
        scene: typeof graph,
        scenes: ReturnType<typeof createTestSceneGraphsByPage>,
      ) => void | Promise<void>,
    ) => {
      commitLabels.push(label);
      if (options.rejectCommit) throw new Error('commit failed');
      options.beforeAction?.();
      await action(graph, createTestSceneGraphsByPage(graph));
    },
  };
  return {
    context: { state } as unknown as SharedEngineContext,
    commitLabels,
    clearedLocks,
  };
}

function replacementContext(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
  options: {
    rejectCommit?: boolean;
    selection?: ReturnType<typeof targetSelection>;
  } = {},
) {
  const commitLabels: string[] = [];
  const state = {
    getSelection: () => options.selection ?? nodeSelection(selectedIds),
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => createTestComponentIndex(graph),
    addNode: (node: Parameters<typeof graph.addNode>[0]) => graph.addNode(node),
    updateComponent: (...args: Parameters<typeof graph.updateComponent>) =>
      graph.updateComponent(...args),
    removeNode: (id: string) => graph.removeNode(id),
    select: (
      targets: Parameters<SharedEngineContext['state']['select']>[0],
    ) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
    },
    commit: async (
      label: string,
      action: (
        scene: typeof graph,
        scenes: ReturnType<typeof createTestSceneGraphsByPage>,
      ) => void | Promise<void>,
    ) => {
      commitLabels.push(label);
      if (options.rejectCommit) throw new Error('commit failed');
      await action(graph, createTestSceneGraphsByPage(graph));
    },
  };
  return {
    context: { state } as unknown as SharedEngineContext,
    commitLabels,
  };
}

/** The four square corners of `createTestNode`'s neutral 100 x 100 box. */
const BOX_CORNERS = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
] as const;

/** Every vertex of the path node a replacement shortcut left selected. */
function replacementPathVertices(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
): PathVertex[] {
  const result = graph.getNode([...selectedIds][0]!)!;
  if (!hasComponent(result, 'path')) throw new Error('expected a path node');
  return result.components.path.subPaths.flatMap((sub) => sub.vertices);
}

/**
 * How many of the box's square corners the contour still lands on. A rounded
 * rectangle stops short of all four; a sharp one sits on every one of them.
 */
function boxCornersOnContour(vertices: readonly PathVertex[]): number {
  return BOX_CORNERS.filter((corner) =>
    vertices.some((v) => Math.hypot(v.x - corner.x, v.y - corner.y) < 0.5),
  ).length;
}

describe('handleEnterEditing', () => {
  it('does not partially enter text editing in a mixed exact selection', () => {
    const graph = createStandaloneSceneGraph();
    const text = createTestNode('text');
    graph.addNode(text);
    const enterEditing = vi.fn();
    const context = {
      state: {
        getSelection: () =>
          targetSelection([
            { kind: 'node', nodeId: text.id },
            {
              kind: 'instance-layer',
              instanceId: 'instance-a',
              layerPath: [componentLayerId('layer-a')],
            },
          ]),
        getGraph: () => graph,
      },
      textEditing: { enterEditing },
    } as unknown as SharedEngineContext;

    handleEnterEditing(context);

    expect(enterEditing).not.toHaveBeenCalled();
  });
});

describe('handleDelete', () => {
  it('does not partially delete the concrete node in a mixed exact selection', async () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const layer: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-a',
      layerPath: [componentLayerId('layer-a')],
    };
    const fixture = deleteContext(graph, new Set([node.id]), {
      selection: targetSelection([{ kind: 'node', nodeId: node.id }, layer]),
    });

    await handleDelete(fixture.context);

    expect(fixture.commitLabels).toEqual([]);
    expect(graph.getNode(node.id)).toBeDefined();
  });

  it('commits source deletion and dependent-instance detach as one Delete action', async () => {
    const { graph, variant, child, instance } = sceneWithUsedVariant();
    const fixture = deleteContext(graph, new Set([variant.id]));

    await handleDelete(fixture.context);

    expect(fixture.commitLabels).toEqual(['Delete']);
    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);
    expect(fixture.clearedLocks).toEqual([child.id, variant.id]);
    expect(selectedNodeIds(fixture.context.state.getSelection()).size).toBe(0);
  });

  it('keeps the selection and graph intact when the Delete commit fails', async () => {
    const { graph, variant, instance } = sceneWithUsedVariant();
    const selectedIds = new Set([variant.id]);
    const fixture = deleteContext(graph, selectedIds, { rejectCommit: true });

    await expect(handleDelete(fixture.context)).rejects.toThrow(
      'commit failed',
    );

    expect(graph.getNode(variant.id)).toBeDefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(true);
    expect(selectedIds).toEqual(new Set([variant.id]));
  });

  it('deletes the selection captured at keypress even if selection changes while the commit waits', async () => {
    const { graph, variant } = sceneWithUsedVariant();
    const unrelated = createTestNode('rect');
    graph.addNode(unrelated);
    const selectedIds = new Set([variant.id]);
    const fixture = deleteContext(graph, selectedIds, {
      beforeAction: () => {
        selectedIds.clear();
        selectedIds.add(unrelated.id);
      },
    });

    await handleDelete(fixture.context);

    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(graph.getNode(unrelated.id)).toBeDefined();
    expect(selectedIds).toEqual(new Set([unrelated.id]));
  });
});

describe('path replacement shortcuts', () => {
  it('does not partially Boolean-replace concrete nodes in a mixed exact selection', async () => {
    const graph = createStandaloneSceneGraph();
    const first = createTestNode('rect');
    const second = createTestNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 100 },
    });
    graph.addNode(first);
    graph.addNode(second);
    const selectedIds = new Set([first.id, second.id]);
    const fixture = replacementContext(graph, selectedIds, {
      selection: targetSelection([
        { kind: 'node', nodeId: first.id },
        { kind: 'node', nodeId: second.id },
        {
          kind: 'instance-layer',
          instanceId: 'instance-a',
          layerPath: [componentLayerId('layer-a')],
        },
      ]),
    });

    await handleBooleanOp(fixture.context, 'u');

    expect(fixture.commitLabels).toEqual([]);
    expect(graph.getNode(first.id)).toBeDefined();
    expect(graph.getNode(second.id)).toBeDefined();
  });

  it('does not partially Flatten the concrete node in a mixed exact selection', async () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const selectedIds = new Set([node.id]);
    const fixture = replacementContext(graph, selectedIds, {
      selection: targetSelection([
        { kind: 'node', nodeId: node.id },
        {
          kind: 'instance-layer',
          instanceId: 'instance-a',
          layerPath: [componentLayerId('layer-a')],
        },
      ]),
    });

    await handleFlatten(fixture.context);

    expect(fixture.commitLabels).toEqual([]);
    expect(graph.getNode(node.id)).toBeDefined();
  });

  it('commits Boolean replacement and component-instance detach atomically', async () => {
    const { graph, set, variant, instance } = sceneWithUsedVariant();
    const second = createTestNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 100 },
    });
    graph.addNode(second);
    const selectedIds = new Set([variant.id, second.id]);
    const fixture = replacementContext(graph, selectedIds);

    await handleBooleanOp(fixture.context, 'u');

    expect(fixture.commitLabels).toEqual(['Boolean Union']);
    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(graph.getNode(second.id)).toBeUndefined();
    expect(graph.getNode(set.id)).toBeUndefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);
    expect(selectedIds.size).toBe(1);
    const result = graph.getNode([...selectedIds][0]!)!;
    expect(result.type).toBe('path');
    expect(hasComponent(result, 'componentVariant')).toBe(false);
  });

  it('commits Flatten replacement and component-instance detach atomically', async () => {
    const { graph, set, variant, instance } = sceneWithUsedVariant();
    const selectedIds = new Set([variant.id]);
    const fixture = replacementContext(graph, selectedIds);

    await handleFlatten(fixture.context);

    expect(fixture.commitLabels).toEqual(['Flatten']);
    expect(graph.getNode(variant.id)).toBeUndefined();
    expect(graph.getNode(set.id)).toBeUndefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(false);
    expect(selectedIds.size).toBe(1);
    const result = graph.getNode([...selectedIds][0]!)!;
    expect(result.type).toBe('path');
    expect(hasComponent(result, 'componentVariant')).toBe(false);
  });

  it('preserves a regular node parent, full transform, and supported appearance', async () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame');
    graph.addNode(parent);
    const source = createTestNode('rect', {
      transform: {
        x: 25,
        y: 35,
        width: 120,
        height: 70,
        rotation: 31,
        skew: 17,
        flipHorizontal: true,
      },
      appearance: { opacity: 0.4, blendMode: 'multiply' },
    });
    graph.addNode(source, parent.id);
    const selectedIds = new Set([source.id]);
    const fixture = replacementContext(graph, selectedIds);

    await handleFlatten(fixture.context);

    const result = graph.getNode([...selectedIds][0]!)!;
    expect(result.parentId).toBe(parent.id);
    expect(result.components.transform).toEqual(source.components.transform);
    expect(result.components.appearance).toEqual(source.components.appearance);
    expect(result.components.fills).toEqual(source.components.fills);
    expect(result.components.strokes).toEqual(source.components.strokes);
    expect(result.components.effects).toEqual(source.components.effects);
  });

  it('flattens a rounded rectangle into a rounded contour, not its square box', async () => {
    const graph = createStandaloneSceneGraph();
    const source = createTestNode('rect', {
      cornerRadius: { cornerRadius: uniformValue(20) },
    });
    graph.addNode(source);
    const selectedIds = new Set([source.id]);
    const fixture = replacementContext(graph, selectedIds);

    await handleFlatten(fixture.context);

    const vertices = replacementPathVertices(graph, selectedIds);
    // The corners are drawn as curves, so the contour carries handles ...
    expect(
      vertices.some((v) => v.handleIn !== null || v.handleOut !== null),
    ).toBe(true);
    // ... and turns before reaching any square corner of the box.
    expect(boxCornersOnContour(vertices)).toBe(0);
  });

  it('respects a rectangle corner radius in a Boolean result', async () => {
    // Two rectangles of identical size and position, intersected. The only
    // difference between the runs is the corner radius of the first one.
    const intersectWithCornerRadius = async (cornerRadius: number) => {
      const graph = createStandaloneSceneGraph();
      const rounded = createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(cornerRadius) },
      });
      const sharp = createTestNode('rect');
      graph.addNode(rounded);
      graph.addNode(sharp);
      const selectedIds = new Set([rounded.id, sharp.id]);
      const fixture = replacementContext(graph, selectedIds);

      await handleBooleanOp(fixture.context, 'i');

      return replacementPathVertices(graph, selectedIds);
    };

    expect(boxCornersOnContour(await intersectWithCornerRadius(0))).toBe(4);
    expect(boxCornersOnContour(await intersectWithCornerRadius(40))).toBe(0);
  });

  it('keeps Boolean sources and selection intact when the commit fails', async () => {
    const { graph, variant, instance } = sceneWithUsedVariant();
    const second = createTestNode('rect');
    graph.addNode(second);
    const selectedIds = new Set([variant.id, second.id]);
    const fixture = replacementContext(graph, selectedIds, {
      rejectCommit: true,
    });

    await expect(handleBooleanOp(fixture.context, 'u')).rejects.toThrow(
      'commit failed',
    );

    expect(graph.getNode(variant.id)).toBeDefined();
    expect(graph.getNode(second.id)).toBeDefined();
    expect(hasComponent(graph.getNode(instance.id)!, 'instance')).toBe(true);
    expect(selectedIds).toEqual(new Set([variant.id, second.id]));
  });
});
