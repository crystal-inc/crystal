// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { SelectionHandler, type SharedEngineContext } from '@repo/renderer';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import * as workspaceActions from '@/features/editor/core/workspace/workspaceActions';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';

import { createTestNode } from '@repo/engine/testing';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';
import {
  SpatialIndex,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';

afterEach(() => {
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

function beginFrameCornerResize(
  harness: Awaited<ReturnType<typeof openFrameResizeHarness>>,
): Point {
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
  const target = { x: handle.screenX + 140, y: handle.screenY + 60 };
  harness.handler.onPointerDown(
    pointer('pointerdown', { x: handle.screenX, y: handle.screenY }),
    harness.context.canvas,
  );
  harness.handler.onPointerMove(
    pointer('pointermove', target),
    harness.context.canvas,
  );
  return target;
}

function addFrameInstanceRootFixture(graph: SceneGraph): void {
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
    name: 'Card',
  };
  const variant = {
    ...createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { width: 240, height: 120 },
    }),
    id: 'variant',
  };
  const instance = {
    ...createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
      transform: { width: 100, height: 60 },
    }),
    id: 'instance',
  };

  graph.batchUpdate(() => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
  });
}

describe('CanvasStateProvider', () => {
  it('projects generic creation properties by node type', () => {
    const properties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontSize: 30,
    };
    creationPropertyMemory.capture('text', properties);

    const state = createStateProvider();

    // `capture` validates each field and stores its own parsed snapshot, so the
    // projection is compared by value — holding the caller's object would let a
    // later mutation reach session-sticky memory.
    expect(state.getCreationProperties('text')).toEqual(properties);
    expect(state.getCreationProperties('text')).not.toBe(properties);
    expect(state.getCreationProperties('rect')).toBeNull();
  });

  it('runs through WorkspaceActionRunner with the active-page scene capability', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-action',
    });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();

    await state.commit('Canvas action', (scene) => {
      scene.addNode({ ...createTestNode('rect'), id: 'from-capability' });
    });

    expect(page.sceneGraph.getNode('from-capability')).toBeDefined();
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject(
      {
        kind: 'local',
        ownerId: 'client-product',
        label: 'Canvas action',
        actionId: expect.any(String),
      },
    );
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('commits semantic canvas edits through the page owning the captured graph', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-semantic-edit',
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'semantic-target',
    });
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();

    await state.commitEditIntents('Canvas opacity', [
      createSetPropertyIntent(
        { kind: 'node', nodeId: 'semantic-target' },
        {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        0.4,
      ),
    ]);

    expect(
      page.sceneGraph.getNode('semantic-target')?.components.appearance.opacity,
    ).toBe(0.4);
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject(
      {
        kind: 'local',
        ownerId: 'client-product',
        label: 'Canvas opacity',
        actionId: expect.any(String),
      },
    );

    setCurrentDoc(null);
    await doc.destroy();
  });

  it('captures frame creation properties after a successful semantic resize', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-frame-resize',
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createTestNode('frame'),
      id: 'frame-target',
    });
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    creationPropertyMemory.reset('frame');
    const state = createStateProvider();

    await state.commitEditIntents('Resize frame', [
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        240,
      ),
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        160,
      ),
    ]);

    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    setCurrentDoc(null);
    await doc.destroy();
  });

  it('preserves frame memory when a semantic resize is rejected', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-rejected-frame-resize',
    });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });

    await expect(
      state.commitEditIntents('Resize missing frame', [
        createSetPropertyIntent(
          nodeSceneTarget('missing-frame'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          320,
        ),
      ]),
    ).rejects.toBeDefined();

    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 220,
      height: 140,
    });

    setCurrentDoc(null);
    await doc.destroy();
  });

  it('captures a selected frame after the real canvas resize commit', async () => {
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

  it('preserves frame memory when the real canvas resize commit rejects', async () => {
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

  it('preserves frame memory when the real canvas resize is cancelled', async () => {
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

  it('captures effective committed geometry for an instance-root frame', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-instance-root-frame-resize',
    });
    const page = doc.getPages()[0]!;
    addFrameInstanceRootFixture(page.sceneGraph);
    const detachGraph = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });
    const state = createStateProvider();

    await state.commitEditIntents('Resize frame instance root', [
      createSetPropertyIntent(
        nodeSceneTarget('instance'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        300,
      ),
      createSetPropertyIntent(
        nodeSceneTarget('instance'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        150,
      ),
    ]);

    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 300,
      height: 150,
    });

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('captures semantic edits from their original context after the active document changes', async () => {
    const committedDoc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-stable-capture-source',
    });
    const committedPage = committedDoc.getPages()[0]!;
    committedPage.sceneGraph.addNode({
      ...createTestNode('frame'),
      id: 'frame-target',
    });
    const detachCommittedGraph = attachSceneGraph(committedPage.sceneGraph);
    setCurrentDoc(committedDoc);
    useActivePageStore.getState().setActivePageId(committedPage.id);
    const state = createStateProvider();

    const otherDoc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-stable-capture-other',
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
    const runSpy = vi
      .spyOn(workspaceActions, 'runWorkspaceAction')
      .mockImplementation((doc, label, action) =>
        originalRunWorkspaceAction(doc, label, async (mutation) => {
          const result = action(mutation);
          actionEntered();
          await gate;
          return result;
        }),
      );

    const pending = state.commitEditIntents('Resize stable frame', [
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        240,
      ),
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        160,
      ),
    ]);
    await entered;

    const detachOtherGraph = attachSceneGraph(otherPage.sceneGraph);
    setCurrentDoc(otherDoc);
    useActivePageStore.getState().setActivePageId(otherPage.id);
    releaseAction();
    await pending;

    expect(
      committedPage.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 240, height: 160 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    runSpy.mockRestore();
    detachOtherGraph();
    detachCommittedGraph();
    setCurrentDoc(null);
    await otherDoc.destroy();
    await committedDoc.destroy();
  });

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
    const cache = new WorldTransformCache();
    const context = interactionContext(state, page.sceneGraph, cache);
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
