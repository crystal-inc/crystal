import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { SelectionHandler, type SharedEngineContext } from '@repo/renderer';
import { createTestNode } from '@repo/engine/testing';
import {
  SpatialIndex,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { LocalScene, nodeSceneTarget, nodeSceneTargets, type SceneGraph } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import * as workspaceActions from '@/features/editor/core/workspace/workspaceActions';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

afterEach(() => {
  vi.restoreAllMocks();
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
  useSelectionStore.getState().clearSelection();
  creationPropertyMemory.resetAll();
});

const CANVAS_RECT = {
  left: 0,
  top: 0,
  right: 800,
  bottom: 600,
  width: 800,
  height: 600,
  x: 0,
  y: 0,
  toJSON: () => ({}),
} as DOMRect;

function pointer(type: string, point: Point): PointerEvent {
  return new PointerEvent(type, {
    clientX: point.x,
    clientY: point.y,
    button: 0,
    pointerId: 1,
  });
}

function rotatePoint(point: Point, pivot: Point, deltaDeg: number): Point {
  const angle = (deltaDeg * Math.PI) / 180;
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  return {
    x: pivot.x + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: pivot.y + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}

function interactionContext(
  state: ReturnType<typeof createStateProvider>,
  graph: SceneGraph,
  cache: WorldTransformCache,
): SharedEngineContext {
  let localPresence: ReturnType<
    SharedEngineContext['presence']['getLocalPresence']
  > = null;
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => CANVAS_RECT;
  return {
    canvas,
    state,
    presence: {
      getLocalPresence: () => localPresence,
      setLocalPresence: (next) => {
        localPresence = next;
      },
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
      setLocalKey: () => {},
      setSharedKey: () => {},
      getKeyedPresences: () => new Map(),
      subscribeKeyed: () => () => {},
    },
    keyboard: {
      onKeydown: () => () => {},
      onKeyup: () => () => {},
    } as unknown as SharedEngineContext['keyboard'],
    dirtyTracker: {
      flush: () =>
        0 as unknown as ReturnType<
          SharedEngineContext['dirtyTracker']['flush']
        >,
      markAll: () => {},
      markNode: () => {},
    },
    getPlugin: () => undefined,
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: cache,
    spatialIndex: new SpatialIndex(),
    localScene: new LocalScene(graph),
    interactionTasks: {} as SharedEngineContext['interactionTasks'],
    lodFlags: {} as SharedEngineContext['lodFlags'],
  };
}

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
  useSelectionStore
    .getState()
    .setSelection([nodeSceneTarget('frame-target')]);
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
    .hitTestSelectionHandles(
      Number.NEGATIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    )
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

    detachOtherGraph();
    await harness.cleanup();
    await otherDoc.destroy();
  });
});

describe('CanvasStateProvider transform notifications — real canvas gestures', () => {
  it('publishes one final graph snapshot for a multi-member rotation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-rotate',
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.batchUpdate(() => {
      page.sceneGraph.addNode({
        ...createTestNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 60 },
        }),
        id: 'left',
      });
      page.sceneGraph.addNode({
        ...createTestNode('rect', {
          transform: { x: 220, y: 90, width: 80, height: 140 },
        }),
        id: 'lower-right',
      });
    });
    const detachGraph = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['left', 'lower-right']));
    const state = createStateProvider();
    const context = interactionContext(
      state,
      page.sceneGraph,
      new WorldTransformCache(),
    );
    const handler = new SelectionHandler();
    handler.init(context);
    const transformInteraction = (
      handler as unknown as {
        transformInteraction: {
          state: { rotatePivot: Point | null } | null;
          hitTestSelectionHandles(
            x: number,
            y: number,
          ): {
            geometry: {
              corners: Array<{
                pos: Point;
                outX: number;
                outY: number;
              }>;
            };
          };
        };
      }
    ).transformInteraction;
    const rotationControl = (): Point => {
      const corner = transformInteraction.hitTestSelectionHandles(
        Number.NEGATIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ).geometry.corners[0];
      if (!corner) throw new Error('selection has no rotation corner');
      return {
        x: corner.pos.x + corner.outX * 8,
        y: corner.pos.y + corner.outY * 8,
      };
    };
    const firstControl = rotationControl();
    const notifications: number[][] = [];
    const unsubscribe = state.subscribe(() => {
      const rotations = ['left', 'lower-right'].map(
        (id) => page.sceneGraph.getNode(id)!.components.transform.rotation,
      );
      if (rotations.some((rotation) => rotation !== 0)) {
        notifications.push(rotations);
      }
    });

    handler.onPointerDown(pointer('pointerdown', firstControl), context.canvas);
    const stablePivot = structuredClone(
      transformInteraction.state?.rotatePivot,
    );
    if (!stablePivot) throw new Error('rotation did not capture a pivot');
    const firstTarget = rotatePoint(firstControl, stablePivot, 37);
    handler.onPointerMove(pointer('pointermove', firstTarget), context.canvas);
    await handler.onPointerUp(
      pointer('pointerup', firstTarget),
      context.canvas,
    );
    unsubscribe();

    expect(notifications).toHaveLength(1);
    expect(notifications[0]![0]).not.toBe(0);
    expect(notifications[0]![1]).toBeCloseTo(notifications[0]![0]!, 9);

    const secondControl = rotationControl();
    handler.onPointerDown(
      pointer('pointerdown', secondControl),
      context.canvas,
    );
    expect(transformInteraction.state?.rotatePivot?.x).toBeCloseTo(
      stablePivot.x,
      9,
    );
    expect(transformInteraction.state?.rotatePivot?.y).toBeCloseTo(
      stablePivot.y,
      9,
    );
    await handler.onPointerUp(
      pointer('pointercancel', secondControl),
      context.canvas,
    );

    handler.destroy();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });
});
