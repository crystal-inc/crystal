import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import {
  buildCornerRadiusHitHandles,
  buildSelectionHitGeometry,
} from '../../src/interactions/helpers/selectionHitGeometry';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';
import {
  beginInteractionOps,
  drainInteractionOps,
  isInteractionCostRecording,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';
import { down, makeCanvas, makeHarness, move, up } from './_selectionHarness';

describe('scene hover while a selection gesture owns the pointer', () => {
  it('restores click hover without deriving control geometry again', async () => {
    const graph = createStandaloneSceneGraph();
    const selected = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(selected);
    const h = makeHarness(graph);
    h.selection.selectedIds = new Set([selected.id]);
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    const wasRecording = isInteractionCostRecording();
    try {
      handler.onPointerDown(down(50, 50), canvas);
      setInteractionCostRecording(true);
      beginInteractionOps();
      await handler.onPointerUp(up(50, 50), canvas);
      const ops = drainInteractionOps();
      expect(h.selection.hoveredId).toBe(selected.id);
      // Same release cost as before hover suppression: click settlement + hover.
      expect(ops.effectiveSceneGraph ?? 0).toBeLessThanOrEqual(3);
    } finally {
      setInteractionCostRecording(wasRecording);
      handler.destroy();
    }
  });

  it('does not restore a released click after the pointer leaves the canvas', async () => {
    const graph = createStandaloneSceneGraph();
    const selected = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(selected);
    const h = makeHarness(graph);
    h.selection.selectedIds = new Set([selected.id]);
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    try {
      handler.onPointerMove(move(50, 50), canvas);
      handler.onPointerDown(down(50, 50), canvas);
      const release = handler.onPointerUp(up(50, 50), canvas);
      handler.clearPointerHover();
      await release;
      expect(h.selection.hoveredId).toBeNull();
    } finally {
      handler.destroy();
    }
  });

  it.each(
    (['drag', 'resize', 'rotate', 'corner-radius', 'marquee'] as const).flatMap(
      (kind) =>
        (['pointerup', 'pointercancel'] as const).map((ending) => ({
          kind,
          ending,
        })),
    ),
  )(
    'suppresses hover during $kind and releases it after $ending',
    async ({ kind, ending }) => {
      const graph = createStandaloneSceneGraph();
      const selected = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const other = createNode('rect', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(selected);
      graph.addNode(other);
      const h = makeHarness(graph);
      h.ctx.state.commitEditIntents = vi.fn(async () => undefined);
      h.selection.selectedIds = new Set([selected.id]);
      const handler = new SelectionHandler();
      handler.init(h.ctx);
      const canvas = makeCanvas();
      const geometryInputs = {
        selectedIds: h.selection.selectedIds,
        graph,
        presence: h.ctx.presence,
        worldTransformCache: h.ctx.worldTransformCache,
        viewport: h.ctx.state.getViewport(),
      };
      const geometry = buildSelectionHitGeometry({
        ...geometryInputs,
        editingNodeId: null,
        hoveredId: null,
      });
      const radius = buildCornerRadiusHitHandles(geometryInputs)[0]!;
      const grab =
        kind === 'rotate'
          ? rotationControlScreenPoint(geometry.corners[0]!)
          : kind === 'corner-radius'
            ? { x: radius.screenX, y: radius.screenY }
            : kind === 'resize'
              ? { x: 100, y: 50 }
              : kind === 'marquee'
                ? { x: 200, y: 150 }
                : { x: 50, y: 50 };
      try {
        handler.onPointerMove(move(350, 50), canvas);
        expect(h.selection.hoveredId).toBe(other.id);
        handler.onPointerDown(down(grab.x, grab.y), canvas);
        handler.onPointerMove(move(350, 50), canvas);
        if (kind !== 'marquee') {
          expect(h.ctx.presence.getLocalPresence()?.kind).toBe(kind);
        }
        expect.soft(h.selection.hoveredId).toBeNull();
        h.keydown(new KeyboardEvent('keydown', { key: 'Meta', metaKey: true }));
        expect.soft(h.selection.hoveredId).toBeNull();
        h.keyup(new KeyboardEvent('keyup', { key: 'Meta' }));
        expect.soft(h.selection.hoveredId).toBeNull();
        await handler.onPointerUp(
          ending === 'pointerup'
            ? up(350, 50)
            : new PointerEvent('pointercancel', { clientX: 350, clientY: 50 }),
          canvas,
        );
        if (ending === 'pointercancel')
          handler.onPointerMove(move(350, 50), canvas);
        expect(h.selection.hoveredId).not.toBeNull();
      } finally {
        handler.destroy();
      }
    },
  );

  it.each(['modifier-keyup', 'pointer-leave'] as const)(
    'keeps hover blocked while saving and respects a later %s',
    async (action) => {
      const graph = createStandaloneSceneGraph();
      const selected = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const group = createNode('group', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(selected);
      graph.addNode(group);
      graph.addNode(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        group.id,
      );
      const h = makeHarness(graph);
      h.selection.selectedIds = new Set([selected.id]);
      let finishSave = () => {};
      const saved = new Promise<void>((resolve) => {
        finishSave = resolve;
      });
      h.ctx.state.commitEditIntents = vi.fn(() => saved);
      const handler = new SelectionHandler();
      handler.init(h.ctx);
      const canvas = makeCanvas();
      const grab = buildCornerRadiusHitHandles({
        selectedIds: h.selection.selectedIds,
        graph,
        presence: h.ctx.presence,
        worldTransformCache: h.ctx.worldTransformCache,
        viewport: h.ctx.state.getViewport(),
      })[0]!;
      try {
        handler.onPointerDown(down(grab.screenX, grab.screenY), canvas);
        handler.onPointerMove(move(350, 50), canvas);
        const release = handler.onPointerUp(
          new PointerEvent('pointerup', {
            clientX: 350,
            clientY: 50,
            metaKey: true,
            ctrlKey: true,
          }),
          canvas,
        );
        h.keyup(new KeyboardEvent('keyup', { key: 'Meta' }));
        if (action === 'pointer-leave') handler.clearPointerHover();
        expect(h.selection.hoveredId).toBeNull();
        finishSave();
        await release;
        expect(h.selection.hoveredId).toBe(
          action === 'pointer-leave' ? null : group.id,
        );
        handler.onPointerMove(move(350, 50), canvas);
        expect(h.selection.hoveredId).toBe(group.id);
      } finally {
        finishSave();
        handler.destroy();
      }
    },
  );
});
