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

describe('scene hover beneath idle selection controls', () => {
  it.each(
    (['rect', 'line'] as const).flatMap((type) =>
      [1, 2].flatMap((scale) =>
        [
          { rotation: 0, skew: 0 },
          { rotation: 37, skew: 0 },
          { rotation: 37, skew: 18 },
        ].map((pose) => ({ type, scale, ...pose })),
      ),
    ),
  )(
    'keeps $type control cursors without body hover at scale $scale, rotation $rotation, skew $skew',
    async ({ type, scale, rotation, skew }) => {
      const graph = createStandaloneSceneGraph();
      const selected = createNode(type, {
        transform: { x: 100, y: 100, width: 100, height: 100, rotation, skew },
      });
      const other = createNode('rect', {
        transform: { x: 40, y: 40, width: 220, height: 220, rotation: 0 },
      });
      graph.addNode(selected);
      graph.addNode(other);
      const h = makeHarness(graph);
      h.selection.selectedIds.add(selected.id);
      h.ctx.state.getViewport = () => ({ x: 0, y: 0, scale });
      const cursor = {
        setHoverCursor: vi.fn(),
        setTemporary: vi.fn(),
        resetTemporary: vi.fn(),
      };
      const originalPlugin = h.ctx.getPlugin;
      vi.spyOn(h.ctx, 'getPlugin').mockImplementation((name) =>
        name === 'cursorManager' ? cursor : originalPlugin(name),
      );
      const handler = new SelectionHandler();
      handler.init(h.ctx);
      const canvas = makeCanvas();
      const inputs = {
        selectedIds: h.selection.selectedIds,
        graph,
        presence: h.ctx.presence,
        worldTransformCache: h.ctx.worldTransformCache,
        viewport: h.ctx.state.getViewport(),
      };
      const geometry = buildSelectionHitGeometry({
        ...inputs,
        editingNodeId: null,
        hoveredId: null,
      });
      const radius = buildCornerRadiusHitHandles(inputs)[0];
      const edge = geometry.handles.find((handle) => handle.position === 'e');
      const controls =
        type === 'line'
          ? [
              {
                kind: 'endpoint',
                x: geometry.segment!.points[0].x - 3,
                y: geometry.segment!.points[0].y,
              },
            ]
          : [
              { kind: 'resize', x: edge!.screenX + 3, y: edge!.screenY },
              {
                kind: 'rotate',
                ...rotationControlScreenPoint(geometry.corners[0]!),
              },
              {
                kind: 'corner-radius',
                x: radius!.screenX + 3,
                y: radius!.screenY,
              },
            ];
      try {
        for (const { kind, x, y } of controls) {
          handler.onPointerMove(move(250 * scale, 150 * scale), canvas);
          expect(h.selection.hoveredId, kind).toBe(other.id);
          cursor.setHoverCursor.mockClear();
          handler.onPointerMove(move(x, y), canvas);
          expect.soft(h.selection.hoveredId, kind).toBeNull();
          expect(cursor.setHoverCursor.mock.lastCall?.[0], kind).toBeTruthy();
          h.keydown(
            new KeyboardEvent('keydown', { key: 'Meta', metaKey: true }),
          );
          expect.soft(h.selection.hoveredId, kind).toBeNull();
          h.keyup(new KeyboardEvent('keyup', { key: 'Meta' }));
          expect.soft(h.selection.hoveredId, kind).toBeNull();
          handler.onPointerDown(down(x, y), canvas);
          await handler.onPointerUp(up(x, y), canvas);
          expect(h.selection.selectedIds, kind).toEqual(new Set([selected.id]));
          expect.soft(h.selection.hoveredId, kind).toBeNull();
          handler.onPointerMove(move(250 * scale, 150 * scale), canvas);
          expect(h.selection.hoveredId, kind).toBe(other.id);
        }
      } finally {
        handler.destroy();
        graph.destroy();
      }
    },
  );
});

it.each(['label', 'read-only'] as const)(
  'preserves the %s body route at a resize target',
  async (route) => {
    const graph = createStandaloneSceneGraph();
    const selected = createNode('rect', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    const other = createNode('rect', {
      transform: { x: 40, y: 40, width: 220, height: 220, rotation: 0 },
    });
    graph.addNode(selected);
    graph.addNode(other);
    const h = makeHarness(graph);
    h.selection.selectedIds.add(selected.id);
    if (route === 'label') h.setLabelHit(other.id);
    else h.ctx.state.isEditable = () => false;
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    try {
      handler.onPointerMove(move(203, 150), canvas);
      expect(h.selection.hoveredId).toBe(other.id);
      handler.onPointerDown(down(203, 150), canvas);
      await handler.onPointerUp(up(203, 150), canvas);
      expect(h.selection.selectedIds).toEqual(new Set([other.id]));
    } finally {
      handler.destroy();
      graph.destroy();
    }
  },
);

it('keeps idle control hover on the shared summary path for a large multiselection', () => {
  const reads: number[] = [];
  for (const count of [2, 100]) {
    const graph = createStandaloneSceneGraph();
    const ids = new Set<string>();
    for (let index = 0; index < count; index++) {
      const node = createNode('rect', {
        transform: {
          x: index * 20,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
        },
      });
      graph.addNode(node);
      ids.add(node.id);
    }
    const width = (count - 1) * 20 + 100;
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: width + 100, height: 200, rotation: 0 },
      }),
    );
    const h = makeHarness(graph);
    h.selection.selectedIds = ids;
    // The production Chrome owner supplies this current, fixed-size summary.
    h.ctx.readSelectionWorldSummary = () => ({
      box: { x: 0, y: 0, width, height: 100, rotation: 0, skew: 0 },
      resize: { enabled: true, visible: true, handleMask: 255 },
      rotation: { enabled: true, visible: true },
    });
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const nodeRead = vi.spyOn(graph, 'getNode');
    try {
      handler.onPointerMove(move(width + 3, 50), makeCanvas());
      expect(h.selection.hoveredId).toBeNull();
      reads.push(nodeRead.mock.calls.length);
    } finally {
      nodeRead.mockRestore();
      handler.destroy();
      graph.destroy();
    }
  }
  // The new suppression gate must not rebuild every member's geometry when
  // cursor hit testing already has the canonical aggregate summary.
  expect(reads[1]!).toBeLessThanOrEqual(reads[0]! + 4);
});
