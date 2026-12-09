import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceActionRunner } from '@repo/workspace';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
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
  captureInternalClipboard,
  getInternalClipboard,
  pasteInternalClipboard,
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
  const selectionWrites: number[] = [];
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
    // Delete prunes the selection in ONE write.
    select: (
      targets: Parameters<SharedEngineContext['state']['select']>[0],
    ) => {
      selectionWrites.push(targets.length);
      selectedIds.clear();
      for (const target of targets)
        if (target.kind === 'node') selectedIds.add(target.nodeId);
    },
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
    selectionWrites,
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

describe('pasteInternalClipboard', () => {
  it('falls back to the root when the captured parent no longer accepts the node', () => {
    const graph = createStandaloneSceneGraph();
    const originalParent = createTestNode('frame');
    graph.addNode(originalParent);
    const source = createTestNode('rect');
    graph.addNode(source, originalParent.id);

    captureInternalClipboard(graph, [source.id]);
    graph.removeNode(originalParent.id);
    graph.addNode({
      ...createTestNode('text'),
      id: originalParent.id,
    });

    const [cloneId] = pasteInternalClipboard(
      {
        state: {
          getGraph: () => graph,
          addNode: (
            node: Parameters<typeof graph.addNode>[0],
            parentId?: string | null,
          ) => graph.addNode(node, parentId ?? undefined),
        },
      } as unknown as SharedEngineContext,
      getInternalClipboard(),
    );

    expect(cloneId).toBeDefined();
    expect(graph.getNode(cloneId!)?.parentId).toBeNull();
  });

  it('preserves current nested semantics and settles the owning Hug island', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 70, height: 60, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 5 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    graph.addNode(outer);
    const source = createTestNode('frame', {
      transform: { x: 10, y: 10, width: 50, height: 40, rotation: 0 },
      children: {
        clipContent: true,
        flexLayout: {
          mode: 'flex',
          direction: 'vertical',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'center', vertical: 'end' },
          distribution: { mode: 'packed', gap: 7 },
          wrap: true,
          counterAxis: { mode: 'space-between', gap: 13 },
          stacking: 'first-on-top',
          padding: { top: 3, right: 4, bottom: 5, left: 6 },
          strokesIncludedInLayout: true,
        },
      },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
      strokes: {
        strokes: [
          {
            paint: {
              type: 'solid',
              color: { r: 0.25, g: 0.5, b: 0.75, a: 1 },
            },
            weight: uniformValue(4),
            opacity: 1,
            position: 'inside',
            visible: true,
          },
        ],
      },
    });
    graph.addNode(source, outer.id);
    const child = createTestNode('rect', {
      transform: { x: 6, y: 3, width: 20, height: 10, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    graph.addNode(child, source.id);
    const state = {
      getGraph: () => graph,
      addNode: (
        node: Parameters<typeof graph.addNode>[0],
        parentId?: string | null,
      ) => graph.addNode(node, parentId ?? undefined),
    };

    const capturedFlexLayout = structuredClone(
      source.components.children!.flexLayout,
    );
    captureInternalClipboard(graph, [source.id]);
    graph.updateComponent(source.id, 'children', {
      flexLayout: {
        ...source.components.children!.flexLayout!,
        distribution: { mode: 'packed', gap: 33 },
      },
    });

    const [cloneId] = pasteInternalClipboard(
      { state } as unknown as SharedEngineContext,
      getInternalClipboard(),
    );

    expect(cloneId).toBeDefined();
    expect(graph.getNode(outer.id)?.components.transform).toMatchObject({
      width: 125,
      height: 60,
    });
    const clone = graph.getNode(cloneId!)!;
    expect(clone.parentId).toBe(outer.id);
    expect(clone.components.children?.flexLayout).toEqual(capturedFlexLayout);
    expect(clone.components.strokes).toMatchObject(source.components.strokes!);
    const [clonedChildId] = graph.getChildIds(clone.id);
    expect(clonedChildId).toBeDefined();
    expect(clonedChildId).not.toBe(child.id);

    graph.updateComponent(clone.id, 'children', {
      flexLayout: {
        ...clone.components.children!.flexLayout!,
        distribution: { mode: 'packed', gap: 99 },
      },
    });
    expect(
      graph.getNode(source.id)?.components.children?.flexLayout?.distribution,
    ).toEqual({ mode: 'packed', gap: 33 });
  });
});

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
  const childCases = [
    { type: 'text', count: 1, depth: 1 },
    { type: 'rect', count: 1, depth: 2 },
    { type: 'rect', count: 3, depth: 1 },
    { type: 'text', count: 3, depth: 2 },
  ] as const;
  const deletionScenarios = (['yjs', 'compact'] as const).flatMap((backend) =>
    (
      [
        { containerType: 'frame', direction: 'plain' },
        { containerType: 'frame', direction: 'horizontal' },
        { containerType: 'frame', direction: 'vertical' },
        { containerType: 'group', direction: 'plain' },
      ] as const
    ).map((parent) => ({ backend, ...parent })),
  );

  it.each(deletionScenarios)(
    'deletes and restores the sibling and depth cases in $backend/$containerType/$direction',
    async ({ backend, containerType, direction }) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: crypto.randomUUID(),
        backend,
      });
      try {
        const runner = new WorkspaceActionRunner(doc);
        // Each case owns a fresh page and a fresh undo history. Groups also
        // cover the formatted-text undo and nested empty-group cascade together.
        const cases =
          containerType === 'group'
            ? [...childCases, { type: 'text', count: 1, depth: 2 } as const]
            : childCases;
        for (const [index, { type, count, depth }] of cases.entries()) {
          const page =
            index === 0
              ? doc.getPages()[0]!
              : doc.getPage(
                  doc.addPage(`${type}, ${count} children, depth ${depth}`),
                )!;
          const graph = page.sceneGraph;
          const containers: string[] = [];
          let parentId: string | null = null;
          for (let level = 0; level < depth; level++) {
            const frame = createTestNode(containerType, {
              children: {
                clipContent: false,
                ...(direction === 'plain'
                  ? {}
                  : {
                      flexLayout: {
                        ...DEFAULT_FLEX_LAYOUT,
                        direction,
                        sizing: { horizontal: 'hug', vertical: 'hug' },
                      },
                    }),
              },
            });
            graph.addNode(frame, parentId);
            containers.push(frame.id);
            parentId = frame.id;
          }
          const children = Array.from({ length: count }, () => {
            const child = createTestNode(type);
            graph.addNode(child, parentId);
            if (type === 'text')
              graph.editTextBody(child.id, (body) => {
                body.setPlainText('Formatted text');
                body.applyMark('fontWeight', 800);
              });
            return child.id;
          });
          const deletedId = children[0]!;
          const selection = new Set([deletedId]);
          const fixture = deleteContext(graph, selection);
          fixture.context.state.getActivePageId = () => page.id;
          fixture.context.state.getComponentIndex = () => doc.componentIndex;
          fixture.context.state.commit = async (label, action) => {
            const result = await runner.run(label, (mutation) =>
              action(mutation.scene(page.id), mutation),
            );
            if (!result.ok) throw new Error(result.error.message);
          };
          doc.undo.clear();

          await handleDelete(fixture.context);

          expect(graph.getNode(deletedId)).toBeUndefined();
          expect(selection.size).toBe(0);
          expect(graph.getChildIds(parentId)).toEqual(children.slice(1));
          for (const id of containers)
            expect(graph.getNode(id) === undefined).toBe(
              containerType === 'group' && count === 1,
            );
          expect(doc.undo.undoStackLength).toBe(1);

          await doc.undo.undoAsync();
          expect(graph.getChildIds(parentId)).toEqual(children);
          expect(graph.getNode(deletedId)?.type).toBe(type);
          if (type === 'text')
            expect(
              graph.readTextBody(deletedId)?.content?.[0]?.content,
            ).toMatchObject([
              {
                type: 'text',
                text: 'Formatted text',
                marks: [{ type: 'fontWeight', attrs: { value: 800 } }],
              },
            ]);

          await doc.undo.redoAsync();
          expect(graph.getNode(deletedId)).toBeUndefined();
          expect(graph.getChildIds(parentId)).toEqual(children.slice(1));
          for (const id of containers)
            expect(graph.getNode(id) === undefined).toBe(
              containerType === 'group' && count === 1,
            );
        }
      } finally {
        await doc.destroy();
      }
    },
  );

  it('settles a current Hug parent inside the Delete action', async () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 65, height: 30, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 5 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    graph.addNode(frame);
    const first = createTestNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 10, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    const second = createTestNode('rect', {
      transform: { x: 35, y: 10, width: 20, height: 10, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    const fixture = deleteContext(graph, new Set([second.id]));

    await handleDelete(fixture.context);

    expect(fixture.commitLabels).toEqual(['Delete']);
    expect(graph.getNode(frame.id)?.components.transform).toMatchObject({
      width: 40,
      height: 30,
    });
  });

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

  it('prunes a deleted multi-selection in one selection write', async () => {
    const graph = createStandaloneSceneGraph();
    const ids = Array.from({ length: 50 }, () => {
      const node = createTestNode('rect');
      graph.addNode(node);
      return node.id;
    });
    const selectedIds = new Set(ids);
    const fixture = deleteContext(graph, selectedIds);

    await handleDelete(fixture.context);

    expect(ids.every((id) => graph.getNode(id) === undefined)).toBe(true);
    expect(selectedIds.size).toBe(0);
    // One write, not one per deleted node: each write is observed, so a write
    // per node made deleting N nodes cost N².
    expect(fixture.selectionWrites).toEqual([0]);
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
    expect(result.components.fills).toMatchObject(source.components.fills!);
    expect(result.components.strokes).toMatchObject(source.components.strokes!);
    expect(result.components.effects).toMatchObject(source.components.effects!);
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
