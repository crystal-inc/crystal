import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { InteractionLayer, SelectionHandler } from '@repo/renderer';
import { createTestNode } from '@repo/engine/testing';
import { WorldTransformCache } from '@repo/engine/geometry';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  interactionContext,
  pointer,
} from './_stateProviderInteractionDomFixtures';

// Pointer coordinates are screen pixels laid out for this camera, not for
// whatever DEFAULT_VIEWPORT currently opens a canvas at.
beforeEach(() => {
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1.25 });
});

afterEach(() => {
  useViewportStore.getState().resetViewport();
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
  useSelectionStore.getState().clearSelection();
  useViewportStore.getState().resetViewport();
});
async function canvasSelection() {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'selection-presentation',
  });
  const page = doc.getPages()[0]!,
    graph = page.sceneGraph;
  for (const [id, x] of [
    ['a', 10],
    ['b', 60],
  ] as const)
    graph.addNode({
      ...createTestNode('rect', {
        transform: { x, y: 10, width: 20, height: 20 },
      }),
      id,
    });
  const detach = attachSceneGraph(graph);
  setCurrentDoc(doc);
  useActivePageStore.getState().setActivePageId(page.id);
  useSelectionStore.getState().clearSelection();
  // These pointer coordinates are authored against a 1:1 canvas camera.
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const state = createStateProvider(),
    context = interactionContext(state, graph, new WorldTransformCache());
  for (const [id, x] of [
    ['a', 10],
    ['b', 60],
  ] as const)
    context.spatialIndex.insert(id, { x, y: 10, width: 20, height: 20 });
  const handler = new SelectionHandler(),
    layer = new InteractionLayer();
  layer.register(handler);
  layer.initAll(context);
  const close = async () => {
    layer.destroy();
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  };
  return { handler, context, state, layer, close };
}
it('marquee publishes live membership but one Layers intent only after release', async () => {
  const { handler, context, close } = await canvasSelection();
  const version = useSelectionStore.getState().selectionCommitVersion;
  try {
    handler.onPointerDown(
      pointer('pointerdown', { x: -20, y: -20 }),
      context.canvas,
    );
    handler.onPointerMove(
      pointer('pointermove', { x: 40, y: 40 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selection.targets.size).toBe(1);
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(version);
    handler.onPointerMove(
      pointer('pointermove', { x: 100, y: 40 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selection.targets.size).toBe(2);
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(version);
    await handler.onPointerUp(
      pointer('pointerup', { x: 100, y: 40 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(
      version + 1,
    );
  } finally {
    await close();
  }
});
it('a cancelled marquee does not reveal Layers', async () => {
  const { handler, context, close } = await canvasSelection();
  const version = useSelectionStore.getState().selectionCommitVersion;
  try {
    handler.onPointerDown(
      pointer('pointerdown', { x: -20, y: -20 }),
      context.canvas,
    );
    handler.onPointerMove(
      pointer('pointermove', { x: 100, y: 40 }),
      context.canvas,
    );
    await handler.onCancel(
      'window-blur',
      pointer('pointercancel', { x: 100, y: 40 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(version);
  } finally {
    await close();
  }
});
it('a canvas click highlights on press and reveals Layers on release', async () => {
  const { handler, context, close } = await canvasSelection();
  const version = useSelectionStore.getState().selectionCommitVersion;
  try {
    handler.onPointerDown(
      pointer('pointerdown', { x: 20, y: 20 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selection.targets.size).toBe(1);
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(version);
    await handler.onPointerUp(
      pointer('pointerup', { x: 20, y: 20 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(
      version + 1,
    );
  } finally {
    await close();
  }
});

it.each(['window-blur', 'page-hidden', 'reset'] as const)(
  'does not reveal after %s while pointer-up persistence is pending',
  async (reason) => {
    const { context, state, layer, close } = await canvasSelection();
    const version = useSelectionStore.getState().selectionCommitVersion;
    const commit = state.commit;
    let release = () => {},
      entered = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const applied = new Promise<void>((resolve) => {
      entered = resolve;
    });
    state.commit = async (...args) => {
      await commit(...args);
      entered();
      await gate;
    };
    try {
      layer.route(pointer('pointerdown', { x: 20, y: 20 }), context.canvas);
      expect([...state.getSelection().targets.values()]).toEqual([
        { kind: 'node', nodeId: 'a' },
      ]);
      layer.route(pointer('pointermove', { x: 120, y: 120 }), context.canvas);
      layer.route(pointer('pointerup', { x: 120, y: 120 }), context.canvas);
      const settled = context.interactionTasks.awaitCurrentTasks();
      const enteredPersistence = await Promise.race([
        applied.then(() => true),
        settled.then(() => false),
      ]);
      expect(enteredPersistence).toBe(true);
      layer.cancelActive(reason);
      release();
      await settled;
      expect(useSelectionStore.getState().selectionCommitVersion).toBe(version);
    } finally {
      release();
      await context.interactionTasks.awaitCurrentTasks();
      await close();
    }
  },
);

it.each([0, 1])(
  'classifies lost capture with buttons=%i using the existing router semantics',
  async (buttons) => {
    const { context, layer, close } = await canvasSelection();
    const version = useSelectionStore.getState().selectionCommitVersion;
    try {
      layer.route(pointer('pointerdown', { x: -20, y: -20 }), context.canvas);
      layer.route(pointer('pointermove', { x: 100, y: 40 }), context.canvas);
      layer.route(
        new PointerEvent('lostpointercapture', {
          pointerId: 1,
          button: 0,
          buttons,
          clientX: 100,
          clientY: 40,
        }),
        context.canvas,
      );
      await context.interactionTasks.awaitCurrentTasks();
      expect(useSelectionStore.getState().selectionCommitVersion).toBe(
        version + (buttons === 0 ? 1 : 0),
      );
    } finally {
      await close();
    }
  },
);

it('ordinary marquee recaptures updated creation properties without republishing identical members', async () => {
  const { handler, context, state, close } = await canvasSelection();
  const graph = state.getGraph();
  const select = vi.spyOn(state, 'select');
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 10, y: 60, width: 20, height: 20 },
    }),
    id: 'memory-frame',
  });
  context.spatialIndex.insert('memory-frame', {
    x: 10,
    y: 60,
    width: 20,
    height: 20,
  });
  try {
    handler.onPointerDown(
      pointer('pointerdown', { x: -20, y: -20 }),
      context.canvas,
    );
    handler.onPointerMove(
      pointer('pointermove', { x: 100, y: 100 }),
      context.canvas,
    );
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 20,
      height: 20,
    });
    const selection = useSelectionStore.getState().selection;
    expect(select).toHaveBeenCalledTimes(1);

    handler.onPointerMove(
      pointer('pointermove', { x: 105, y: 105 }),
      context.canvas,
    );
    expect(select).toHaveBeenCalledTimes(1);

    graph.updateComponent('memory-frame', 'transform', { width: 30 });
    handler.onPointerMove(
      pointer('pointermove', { x: 110, y: 110 }),
      context.canvas,
    );
    expect(useSelectionStore.getState().selection).toBe(selection);
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 30,
      height: 20,
    });
    expect(select).toHaveBeenCalledTimes(1);

    handler.onPointerMove(
      pointer('pointermove', { x: 115, y: 115 }),
      context.canvas,
    );
    expect(select).toHaveBeenCalledTimes(1);
    expect(useSelectionStore.getState().selection).toBe(selection);
    await handler.onPointerUp(
      pointer('pointerup', { x: 115, y: 115 }),
      context.canvas,
    );
  } finally {
    select.mockRestore();
    creationPropertyMemory.reset('frame');
    await close();
  }
});
