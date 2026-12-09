import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { CreationHandler, SelectionHandler } from '@repo/renderer';
import { createTestNode } from '@repo/engine/testing';
import { WorldTransformCache, type Point } from '@repo/engine/geometry';
import { nodeSceneTarget } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import * as workspaceActions from '@/features/editor/core/workspace/workspaceActions';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  interactionContext,
  pointer,
} from './_stateProviderInteractionDomFixtures';

afterEach(() => {
  vi.restoreAllMocks();
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
  useSelectionStore.getState().clearSelection();
  creationPropertyMemory.resetAll();
});

async function openFrameResizeHarness(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('frame'),
    id: 'frame-target',
  });
  const detachGraph = attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  useActivePageStore.getState().setActivePageId(page.id);
  useViewportStore.setState({ x: 0, y: 0, scale: 1 });
  useSelectionStore.getState().setSelection([nodeSceneTarget('frame-target')]);
  const state = createStateProvider();
  const context = interactionContext(
    state,
    page.sceneGraph,
    new WorldTransformCache(),
  );
  const handler = new SelectionHandler();
  handler.init(context);

  return {
    doc,
    page,
    state,
    context,
    handler,
    cleanup: async () => {
      handler.destroy();
      detachGraph();
      setCurrentDoc(null);
      await doc.destroy();
    },
  };
}

type FrameResizeHarness = Awaited<ReturnType<typeof openFrameResizeHarness>>;

function southeastHandle(harness: FrameResizeHarness): Point {
  const transformInteraction = (
    harness.handler as unknown as {
      transformInteraction: {
        hitTestSelectionHandles(
          x: number,
          y: number,
        ): {
          geometry: {
            handles: Array<{
              position: string;
              screenX: number;
              screenY: number;
            }>;
          };
        };
      };
    }
  ).transformInteraction;
  const handle = transformInteraction
    .hitTestSelectionHandles(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY)
    .geometry.handles.find(({ position }) => position === 'se');
  if (!handle) throw new Error('selected frame has no southeast resize handle');
  return { x: handle.screenX, y: handle.screenY };
}

function beginFrameCornerResize(harness: FrameResizeHarness): Point {
  const start = southeastHandle(harness);
  const target = { x: start.x + 140, y: start.y + 60 };
  harness.handler.onPointerDown(
    pointer('pointerdown', start),
    harness.context.canvas,
  );
  harness.handler.onPointerMove(
    pointer('pointermove', target),
    harness.context.canvas,
  );
  return target;
}

describe('CanvasStateProvider creation-property capture — real canvas gestures', () => {
  it('captures a selected frame after a successful resize commit', async () => {
    const harness = await openFrameResizeHarness(
      'state-provider-canvas-frame-resize',
    );
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });

    const target = beginFrameCornerResize(harness);
    await harness.handler.onPointerUp(
      pointer('pointerup', target),
      harness.context.canvas,
    );

    expect(
      harness.page.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 240, height: 160 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    await harness.cleanup();
  });

  it('preserves frame memory when a resize commit rejects', async () => {
    const harness = await openFrameResizeHarness(
      'state-provider-rejected-canvas-frame-resize',
    );
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });
    const commit = harness.state.commit;
    harness.state.commit = (label, finalize) =>
      commit(label, async (scene, scenes) => {
        await finalize(scene, scenes);
        throw new Error('resize rejected after write');
      });

    const target = beginFrameCornerResize(harness);
    await expect(
      harness.handler.onPointerUp(
        pointer('pointerup', target),
        harness.context.canvas,
      ),
    ).rejects.toThrow('resize rejected after write');

    expect(
      harness.page.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 100, height: 100 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 220,
      height: 140,
    });

    await harness.cleanup();
  });

  it('preserves frame memory when a resize is cancelled', async () => {
    const harness = await openFrameResizeHarness(
      'state-provider-cancelled-canvas-frame-resize',
    );
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });

    const target = beginFrameCornerResize(harness);
    await harness.handler.onPointerUp(
      pointer('pointercancel', target),
      harness.context.canvas,
    );

    expect(
      harness.page.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 100, height: 100 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 220,
      height: 140,
    });

    await harness.cleanup();
  });

  it('preserves frame memory for an out-and-back resize', async () => {
    const harness = await openFrameResizeHarness(
      'state-provider-out-and-back-frame-resize',
    );
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });
    const start = southeastHandle(harness);
    const away = { x: start.x + 140, y: start.y + 60 };

    harness.handler.onPointerDown(
      pointer('pointerdown', start),
      harness.context.canvas,
    );
    harness.handler.onPointerMove(
      pointer('pointermove', away),
      harness.context.canvas,
    );
    harness.handler.onPointerMove(
      pointer('pointermove', start),
      harness.context.canvas,
    );
    await harness.handler.onPointerUp(
      pointer('pointerup', start),
      harness.context.canvas,
    );

    expect(
      harness.page.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 100, height: 100 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 220,
      height: 140,
    });

    await harness.cleanup();
  });

  it('captures from the committed graph after the active document changes while commit resolves', async () => {
    const harness = await openFrameResizeHarness(
      'state-provider-stable-transform-capture-source',
    );
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });
    const otherDoc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-stable-transform-capture-other',
    });
    const otherPage = otherDoc.getPages()[0]!;
    otherPage.sceneGraph.addNode({
      ...createTestNode('frame', {
        transform: { width: 480, height: 360 },
      }),
      id: 'frame-target',
    });

    let actionEntered!: () => void;
    let releaseAction!: () => void;
    const entered = new Promise<void>((resolve) => {
      actionEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseAction = resolve;
    });
    const originalRunWorkspaceAction = workspaceActions.runWorkspaceAction;
    vi.spyOn(workspaceActions, 'runWorkspaceAction').mockImplementation(
      (doc, label, action) =>
        originalRunWorkspaceAction(doc, label, async (mutation) => {
          const result = action(mutation);
          actionEntered();
          await gate;
          return result;
        }),
    );

    const target = beginFrameCornerResize(harness);
    const pending = harness.handler.onPointerUp(
      pointer('pointerup', target),
      harness.context.canvas,
    );
    await entered;

    const detachOtherGraph = attachSceneGraph(otherPage.sceneGraph);
    setCurrentDoc(otherDoc);
    useActivePageStore.getState().setActivePageId(otherPage.id);
    releaseAction();
    await pending;

    expect(
      harness.page.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 240, height: 160 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    // Release the old editor observer before detaching the active replacement
    // graph. The store now correctly publishes null after its final owner leaves.
    await harness.cleanup();
    detachOtherGraph();
    await otherDoc.destroy();
  });
});

describe('CanvasStateProvider creation-property capture — direct creation', () => {
  it('remembers the released size of a drag-created frame for the next click', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-drag-created-frame',
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    useViewportStore.setState({ x: 0, y: 0, scale: 1 });
    const state = createStateProvider();
    const context = interactionContext(
      state,
      page.sceneGraph,
      new WorldTransformCache(),
    );
    const handler = new CreationHandler();
    handler.init(context);
    const frames = () =>
      [...page.sceneGraph.getAllNodes().values()].filter(
        (node) => node.type === 'frame',
      );

    state.setActiveTool('frame');
    handler.onPointerDown(
      pointer('pointerdown', { x: 100, y: 100 }),
      context.canvas,
    );
    // The first move past the drag threshold inserts and selects the node at
    // this tiny geometry; only the release carries the size the user drew.
    await handler.onPointerMove(
      pointer('pointermove', { x: 102, y: 102 }),
      context.canvas,
    );
    await handler.onPointerMove(
      pointer('pointermove', { x: 340, y: 260 }),
      context.canvas,
    );
    await handler.onPointerUp(
      pointer('pointerup', { x: 340, y: 260 }),
      context.canvas,
    );
    expect(frames()[0]?.components.transform).toMatchObject({
      width: 240,
      height: 160,
    });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    state.setActiveTool('frame');
    handler.onPointerDown(
      pointer('pointerdown', { x: 600, y: 400 }),
      context.canvas,
    );
    await handler.onPointerUp(
      pointer('pointerup', { x: 600, y: 400 }),
      context.canvas,
    );
    expect(frames()[1]?.components.transform).toMatchObject({
      width: 240,
      height: 160,
    });

    handler.destroy();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });
});
