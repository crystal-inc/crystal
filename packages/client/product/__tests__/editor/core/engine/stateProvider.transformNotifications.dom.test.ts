import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { SelectionHandler } from '@repo/renderer';
import {
  SELECTION_HANDLE_SIZE,
  SELECTION_RESIZE_HIT_RADIUS,
  SELECTION_ROTATE_ZONE,
} from '@repo/renderer/config';
import { createTestNode } from '@repo/engine/testing';
import {
  WorldTransformCache,
  worldToScreen,
  type Point,
} from '@repo/engine/geometry';
import { nodeSceneTargets } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  interactionContext,
  pointer,
  rotatePoint,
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
      // The middle of the rotate band: past the resize reach, inside the zone.
      const radius =
        (SELECTION_RESIZE_HIT_RADIUS +
          SELECTION_HANDLE_SIZE / 2 +
          SELECTION_ROTATE_ZONE) /
        2;
      return {
        x: corner.pos.x + corner.outX * radius,
        y: corner.pos.y + corner.outY * radius,
      };
    };
    const firstControl = rotationControl();
    // Count GRAPH snapshots, not every store notification: the provider also
    // publishes hover changes, and the selection handler refreshes hover at
    // the pointer once a control gesture settles. Only a notification that
    // arrives with a new graph version is a published graph snapshot.
    const notifications: number[][] = [];
    let observedVersion = page.sceneGraph.getVersion();
    const unsubscribe = state.subscribe(() => {
      const version = page.sceneGraph.getVersion();
      if (version === observedVersion) return;
      observedVersion = version;
      notifications.push(
        ['left', 'lower-right'].map(
          (id) => page.sceneGraph.getNode(id)!.components.transform.rotation,
        ),
      );
    });

    handler.onPointerDown(pointer('pointerdown', firstControl), context.canvas);
    const stablePivot = structuredClone(
      transformInteraction.state?.rotatePivot,
    );
    if (!stablePivot) throw new Error('rotation did not capture a pivot');
    const firstTarget = rotatePoint(
      firstControl,
      worldToScreen(stablePivot, state.getViewport()),
      37,
    );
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
