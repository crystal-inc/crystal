import { describe, expect, it, vi } from 'vitest';
import {
  createInstanceNode,
  hasComponent,
  type BaseNode,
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
  pasteNodeIds,
} from '../../src/shortcuts/actions';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { selectedNodeIds } from '../../src/selection/projectSceneSelection';
import {
  nodeIdsFromTargets,
  nodeSelection,
  targetSelection,
} from '../_sceneSelection';

type StandaloneGraph = ReturnType<typeof createStandaloneSceneGraph>;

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

/**
 * A paste context over one graph. `addNode` and `createInstance` are the two
 * state verbs the pre-forest paste reached for to place a copy itself; both are
 * recorded so a test can assert that paste no longer carries a placement policy
 * of its own.
 */
function pasteContext(graph: StandaloneGraph) {
  const createInstance = vi.fn(
    (
      componentSetId: string,
      position: { x: number; y: number },
      variantId?: string,
    ): string | null => {
      const set = graph.getNode(componentSetId);
      const activeId =
        variantId ?? set?.components.componentSet?.defaultVariantId;
      const variant = activeId ? graph.getNode(activeId) : undefined;
      if (!set || !variant) return null;
      const node = createInstanceNode({
        transform: {
          x: position.x,
          y: position.y,
          width: variant.components.transform.width,
          height: variant.components.transform.height,
          rotation: 0,
        },
        componentSetId,
        variantId: variant.id,
      });
      graph.addNode(node, set.parentId);
      return node.id;
    },
  );
  const addNode = vi.fn((node: BaseNode, parentId?: string | null) => {
    graph.addNode(node, parentId ?? undefined);
  });
  const state = { getGraph: () => graph, addNode, createInstance };
  return {
    context: { state } as unknown as SharedEngineContext,
    addNode,
    createInstance,
  };
}

/** Name a freshly built node so a copy of it can be found by name. */
function named(node: BaseNode, name: string): BaseNode {
  node.name = name;
  return node;
}

/** The one descendant of `rootId` called `name`, or `undefined`. */
function descendantNamed(
  graph: StandaloneGraph,
  rootId: string,
  name: string,
): BaseNode | undefined {
  return graph.getDescendants(rootId).find((node) => node.name === name);
}

function requireDescendantNamed(
  graph: StandaloneGraph,
  rootId: string,
  name: string,
): BaseNode {
  const node = descendantNamed(graph, rootId, name);
  if (!node) throw new Error(`no descendant of ${rootId} named ${name}`);
  return node;
}

/** A root-level ComponentSet whose only variant sits at (30, 40) inside it. */
function setWithOffsetVariant() {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 200 },
    componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
  });
  graph.addNode(set);
  const variant = createTestNode('frame', {
    transform: { x: 30, y: 40, width: 100, height: 100 },
    componentVariant: { coordinates: {} },
  });
  graph.addNode(variant, set.id);
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
  });
  return {
    graph,
    set: graph.getNode(set.id)!,
    variant: graph.getNode(variant.id)!,
  };
}

/**
 * An outer ComponentSet whose variant holds BOTH an inner ComponentSet and an
 * instance of that inner set — the reference a copy of the outer set has to
 * follow into its own copies rather than leaving pointed at the original.
 */
function componentSetWithNestedInstance() {
  const graph = createStandaloneSceneGraph();

  const outerSet = named(
    createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    }),
    'Outer set',
  );
  graph.addNode(outerSet);
  const outerVariant = named(
    createTestNode('frame', { componentVariant: { coordinates: {} } }),
    'Outer variant',
  );
  graph.addNode(outerVariant, outerSet.id);
  graph.updateComponent(outerSet.id, 'componentSet', {
    defaultVariantId: outerVariant.id,
  });

  const innerSet = named(
    createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    }),
    'Inner set',
  );
  graph.addNode(innerSet, outerVariant.id);
  const innerVariant = named(
    createTestNode('frame', { componentVariant: { coordinates: {} } }),
    'Inner variant',
  );
  graph.addNode(innerVariant, innerSet.id);
  graph.updateComponent(innerSet.id, 'componentSet', {
    defaultVariantId: innerVariant.id,
  });

  const nested = named(
    createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: innerSet.id,
      variantId: innerVariant.id,
    }),
    'Nested instance',
  );
  graph.addNode(nested, outerVariant.id);

  return {
    graph,
    outerSet: graph.getNode(outerSet.id)!,
    innerSet: graph.getNode(innerSet.id)!,
    innerVariant: graph.getNode(innerVariant.id)!,
    nested: graph.getNode(nested.id)!,
  };
}

/** A placed frame holding one empty (degenerate) text node and one real rect. */
function frameWithDegenerateTextDescendant() {
  const graph = createStandaloneSceneGraph();
  const root = named(
    createTestNode('frame', {
      transform: { x: 100, y: 200, width: 300, height: 300 },
    }),
    'Frame',
  );
  graph.addNode(root);
  graph.addNode(named(createTestNode('text'), 'Empty text'), root.id);
  graph.addNode(named(createTestNode('rect'), 'Keeper'), root.id);
  return { graph, root: graph.getNode(root.id)! };
}

describe('pasteNodeIds', () => {
  it('pastes a direct variant as an instance and returns its id for selection', () => {
    const { graph, set, variant } = setWithOffsetVariant();
    const { context, addNode, createInstance } = pasteContext(graph);

    const ids = pasteNodeIds(context, [variant.id]);

    expect(ids).toHaveLength(1);
    expect(graph.getNode(ids[0]!)?.components.instance).toMatchObject({
      componentSetId: set.id,
      variantId: variant.id,
    });
    // Paste no longer places anything itself: the forest writes the copies, so
    // neither state verb the old branching reached for is called.
    expect(createInstance).not.toHaveBeenCalled();
    expect(addNode).not.toHaveBeenCalled();
  });

  it('offsets a pasted variant instance from the variant, not from its ComponentSet', () => {
    const { graph, set, variant } = setWithOffsetVariant();
    const { context } = pasteContext(graph);

    const [copyId] = pasteNodeIds(context, [variant.id]);

    const copy = graph.getNode(copyId!)!;
    // The instance is a SIBLING of the set carrying the variant's own world
    // placement, so +20/+20 is measured from the variant (30, 40) rather than
    // from the set's box (0, 0).
    expect(copy.parentId).toBe(set.parentId);
    expect(copy.components.transform).toMatchObject({ x: 50, y: 60 });
  });

  it('pastes a whole ComponentSet with internal nested references remapped', () => {
    const { graph, outerSet, innerSet, innerVariant, nested } =
      componentSetWithNestedInstance();
    const { context } = pasteContext(graph);

    const [copiedOuterId] = pasteNodeIds(context, [outerSet.id]);

    const copiedInner = requireDescendantNamed(
      graph,
      copiedOuterId!,
      'Inner set',
    );
    const copiedNested = requireDescendantNamed(
      graph,
      copiedOuterId!,
      'Nested instance',
    );
    expect(copiedInner.id).not.toBe(innerSet.id);
    expect(copiedNested.components.instance?.componentSetId).toBe(
      copiedInner.id,
    );
    // The original family is untouched.
    expect(graph.getNode(nested.id)?.components.instance).toMatchObject({
      componentSetId: innerSet.id,
      variantId: innerVariant.id,
    });
  });

  it('repoints a pasted instance at the pasted ComponentSet when both are pasted together', () => {
    const { graph, set, variant, instance } = sceneWithUsedVariant();
    const { context } = pasteContext(graph);

    const ids = pasteNodeIds(context, [set.id, instance.id]);

    expect(ids).toHaveLength(2);
    const copiedSet = graph.getNode(ids[0]!)!;
    const copiedInstance = graph.getNode(ids[1]!)!;
    expect(copiedSet.id).not.toBe(set.id);
    expect(copiedInstance.components.instance?.componentSetId).toBe(
      copiedSet.id,
    );
    expect(copiedInstance.components.instance?.variantId).not.toBe(variant.id);
  });

  it('pastes the survivor after one of two copied nodes is deleted', () => {
    const graph = createStandaloneSceneGraph();
    const survivor = named(createTestNode('rect'), 'Survivor');
    const doomed = named(
      createTestNode('rect', { transform: { x: 300 } }),
      'Doomed',
    );
    graph.addNode(survivor);
    graph.addNode(doomed);
    const { context } = pasteContext(graph);
    // The clipboard is written on copy and pruned by nothing, so it still
    // names a node the user has since deleted.
    const clipboard = [survivor.id, doomed.id];
    graph.removeNode(doomed.id);

    const ids = pasteNodeIds(context, clipboard);

    expect(ids).toHaveLength(1);
    const copy = graph.getNode(ids[0]!)!;
    expect(copy.name).toBe('Survivor');
    expect(copy.id).not.toBe(survivor.id);
    expect(copy.components.transform).toMatchObject({
      x: survivor.components.transform.x + 20,
      y: survivor.components.transform.y + 20,
    });
  });

  it('pastes nothing when no clipboard id still resolves', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createTestNode('rect');
    graph.addNode(rect);
    const { context } = pasteContext(graph);

    const ids = pasteNodeIds(context, ['gone', 'also-gone']);

    expect(ids).toEqual([]);
    expect(graph.getAllNodes().size).toBe(1);
  });

  it('retains +20/+20 root placement and descendant cleanup', () => {
    const { graph, root } = frameWithDegenerateTextDescendant();
    const { context } = pasteContext(graph);

    const [copyId] = pasteNodeIds(context, [root.id]);

    expect(graph.getNode(copyId!)?.components.transform).toMatchObject({
      x: root.components.transform.x + 20,
      y: root.components.transform.y + 20,
    });
    expect(descendantNamed(graph, copyId!, 'Empty text')).toBeUndefined();
    expect(descendantNamed(graph, copyId!, 'Keeper')).toBeDefined();
    // The source's own degenerate descendant is left exactly as it was.
    expect(descendantNamed(graph, root.id, 'Empty text')).toBeDefined();
  });
});
