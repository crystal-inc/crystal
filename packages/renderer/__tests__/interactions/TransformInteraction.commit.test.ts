import type { EditIntent } from '@repo/engine/operations';
/**
 * TransformInteraction — the COMMIT path (onPointerUp), driven end-to-end.
 *
 * These paths were previously UNTESTED — the presence-reading suites
 * (modifiers / groupScale / constraintReflow / snapBypass / forkHandleGrab)
 * never call `onPointerUp`, so they'd stay green even if the commit regressed.
 * The node-overlay lifecycle routes commit through
 * `gesture.commit(label, finalize)`. The explicit finalize is load-bearing:
 *
 *  - The gesture PREVIEWS constraint-frame children live (presence), but the
 *    committed set is `lastUpdates` — which EXCLUDES those children. Writing them
 *    on commit would let `SceneGeometrySystem` reflow the already-reflowed child off
 *    a stale prev-size → double-apply (a `max` child would land at 260, not 160).
 *    The commit must therefore coordinate with `SceneGeometrySystem`.
 *  - The commit carries two side effects the override map can't express: a
 *    resized auto-layout frame's `widthSizing`/`heightSizing` → `'fixed'`, and a
 *    resized text node's `autoResize` → `'fixed'`.
 *
 * Every test asserts the COMMITTED graph (not presence) after `onPointerUp`.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene, type SceneTarget } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  canonicalLinearSegment,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  invertAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { nodeSelection } from '../_sceneSelection';
import {
  testCanvasStateProvider,
  applyEditIntentsToGraph,
} from './_testCanvasStateProvider';

function makeCtx(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
) {
  let lastPresence: unknown = null;
  const commits: string[] = [];
  const captures: Array<readonly SceneTarget[]> = [];
  const keydowns = new Set<(event: KeyboardEvent) => void>();
  const keyups = new Set<(event: KeyboardEvent) => void>();

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    // Runs the commit body synchronously against the real graph (mirrors
    // doc.atomic's one-batch semantics closely enough for these assertions) and
    // records the label so "one undo entry" is a length-1 check.
    commit: async (
      label: string,
      fn: (scene: typeof graph) => void,
    ): Promise<void> => {
      commits.push(label);
      fn(graph);
    },
    commitEditIntents: async (
      label: string,
      intents: readonly EditIntent[],
    ) => {
      commits.push(label);
      applyEditIntentsToGraph(graph, intents, 'page-1');
    },
    createCreationPropertyCapture: () => (targets: readonly SceneTarget[]) => {
      captures.push(targets);
    },
    commitEphemeral: (write: () => void) => write(),
  });

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: {
      onKeydown: (callback: (event: KeyboardEvent) => void) => {
        keydowns.add(callback);
        return () => keydowns.delete(callback);
      },
      onKeyup: (callback: (event: KeyboardEvent) => void) => {
        keyups.add(callback);
        return () => keyups.delete(callback);
      },
    },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      setLocalPresence: (p: unknown) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  return {
    ctx,
    getPresence: () => lastPresence,
    commits,
    captures,
    keydowns,
    keyups,
    emitShift: (held: boolean) => {
      const event = new KeyboardEvent(held ? 'keydown' : 'keyup', {
        key: 'Shift',
        shiftKey: held,
      });
      for (const callback of held ? keydowns : keyups) callback(event);
    },
  };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function ptr(
  type: string,
  screenX: number,
  screenY: number,
  mod = false,
  shiftKey = false,
): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey,
    altKey: false,
    metaKey: mod,
    ctrlKey: mod,
    type,
  } as unknown as PointerEvent;
}

/** Minimal DirtyFlags for driving SceneGeometrySystem.update in a test. */
function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

describe('TransformInteraction commit — constraint children are NOT double-applied', () => {
  it('commits parent + constraint child atomically, then the system does not apply it twice', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'f',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 60, y: 10, width: 20, height: 20, rotation: 0 },
        }),
        id: 'a',
      },
      'f',
    );
    graph.updateComponent('a', 'constraints', {
      horizontal: 'max',
      vertical: 'min',
    });

    const { ctx, commits } = makeCtx(graph, new Set(['f']));

    // SceneGeometrySystem must first see the frame at 100 (seeds its last size), so a
    // later resize registers as a size delta rather than a first-sight seed.
    const system = new SceneGeometrySystem();
    system.init({
      state: {
        getGraph: () => graph,
        getEditingState: () => ({ nodeId: null }),
        commitEphemeral: (write: () => void) => write(),
      },
    } as never);
    system.update(emptyDirty()); // seed frame lastSize = 100×100

    const t = new TransformInteraction(ctx);
    // Grab the E handle at world (100,50), widen the frame 100→200.
    t.onPointerDown(ptr('pointerdown', 100, 50), { x: 100, y: 50 }, RECT);
    t.onPointerMove(ptr('pointermove', 200, 50), { x: 200, y: 50 }, RECT);
    const observed: number[][] = [];
    const stop = graph.subscribeNodes(['f', 'a'], () => {
      observed.push([graph.getNode('f')!.components.transform.width, graph.getNode('a')!.components.transform.x]);
    });
    await t.onPointerUp(ptr('pointerup', 200, 50));
    stop();
    expect(observed).toEqual([[200, 160]]);

    // Exactly one undo entry.
    expect(commits).toEqual(['Resize']);
    // The frame box committed to 200.
    expect(graph.getNode('f')!.components.transform.width).toBe(200);
    // The gesture writes the resolved child in the SAME atomic as the frame.
    expect(graph.getNode('a')!.components.transform.x).toBe(160);

    // The coordination token advances SceneGeometrySystem's baseline without a
    // second reflow. A stale 100px baseline would incorrectly move x to 260.
    system.update(emptyDirty());
    expect(graph.getNode('a')!.components.transform.x).toBe(160);
  });
});

describe('TransformInteraction commit — sizing-mode side effects', () => {
  it('detaches only the transform sources changed by a direct resize', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
        valueSources: {
          sources: {
            'transform:x': { source: '{position.x}' },
            'transform:width': { source: '{size.width}' },
            'transform:height': { source: '{size.height}' },
          },
        },
      }),
      id: 'sourced',
    });

    const { ctx, commits } = makeCtx(graph, new Set(['sourced']));
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(
      ptr('pointerdown', 100, 40),
      { x: 100, y: 40 },
      RECT,
    );
    interaction.onPointerMove(
      ptr('pointermove', 150, 40),
      { x: 150, y: 40 },
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', 150, 40));

    expect(commits).toEqual(['Resize']);
    expect(graph.getNode('sourced')!.components.transform.width).toBe(150);
    expect(graph.getNode('sourced')!.components.valueSources?.sources).toEqual({
      'transform:x': { source: '{position.x}' },
      'transform:height': { source: '{size.height}' },
    });
  });

  it('resizing an auto-layout frame commits widthSizing/heightSizing = fixed', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'af',
    });
    // DEFAULT_FLEX_LAYOUT hugs on both axes — so the flip to 'fixed' is visible.
    graph.updateComponent('af', 'children', {
      flexLayout: DEFAULT_FLEX_LAYOUT,
    });

    const { ctx, commits } = makeCtx(graph, new Set(['af']));
    const t = new TransformInteraction(ctx);
    // Grab the SE corner at world (100,100), drag to (150,150) → both dims change.
    t.onPointerDown(ptr('pointerdown', 100, 100), { x: 100, y: 100 }, RECT);
    t.onPointerMove(ptr('pointermove', 150, 150), { x: 150, y: 150 }, RECT);
    await t.onPointerUp(ptr('pointerup', 150, 150));

    expect(commits).toEqual(['Resize']);
    const layout = graph.getNode('af')!.components.children!.flexLayout!;
    expect(layout.sizing.horizontal).toBe('fixed');
    expect(layout.sizing.vertical).toBe('fixed');
  });

  it('resizing a text node commits autoResize = fixed', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      }),
      id: 't',
    });
    // Start from a non-fixed autoResize so the flip is observable.
    graph.updateComponent('t', 'text', { autoResize: 'auto-both' });

    const { ctx, commits } = makeCtx(graph, new Set(['t']));
    const t = new TransformInteraction(ctx);
    // Grab the SE corner at world (100,40), drag to (150,80).
    t.onPointerDown(ptr('pointerdown', 100, 40), { x: 100, y: 40 }, RECT);
    t.onPointerMove(ptr('pointermove', 150, 80), { x: 150, y: 80 }, RECT);
    await t.onPointerUp(ptr('pointerup', 150, 80));

    expect(commits).toEqual(['Resize']);
    expect(graph.getNode('t')!.components.text!.autoResize).toBe('fixed');
  });
});

describe('TransformInteraction commit — one entry per gesture, cancel discards', () => {
  it('does not consume a driver detail=2 drag on a non-auto-layout node', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      }),
      id: 'a',
    });
    const { ctx } = makeCtx(graph, new Set(['a']));
    const interaction = new TransformInteraction(ctx);
    const down = { ...ptr('pointerdown', 100, 40), detail: 2 } as PointerEvent;

    expect(interaction.onPointerDown(down, { x: 100, y: 40 }, RECT)).toBe(true);
    interaction.onPointerMove(
      ptr('pointermove', 140, 40),
      { x: 140, y: 40 },
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', 140, 40));

    expect(graph.getNode('a')!.components.transform.width).toBe(140);
  });

  it('a plain resize commits the moved node exactly once', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
      }),
      id: 'a',
    });

    const { ctx, commits, getPresence, captures } = makeCtx(
      graph,
      new Set(['a']),
    );
    const t = new TransformInteraction(ctx);
    // Grab the E handle at world (200,90), widen +50 → width 150.
    t.onPointerDown(ptr('pointerdown', 200, 90), { x: 200, y: 90 }, RECT);
    t.onPointerMove(ptr('pointermove', 250, 90), { x: 250, y: 90 }, RECT);
    await t.onPointerUp(ptr('pointerup', 250, 90));

    // ONE undo entry, the committed width, presence cleared.
    expect(commits).toEqual(['Resize']);
    expect(captures).toEqual([[{ kind: 'node', nodeId: 'a' }]]);
    expect(graph.getNode('a')!.components.transform.width).toBe(150);
    expect(getPresence()).toBeNull();
  });

  it('pointercancel discards — no commit, committed graph unchanged, presence cleared', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
      }),
      id: 'a',
    });

    const { ctx, commits, getPresence, captures } = makeCtx(
      graph,
      new Set(['a']),
    );
    const t = new TransformInteraction(ctx);
    // Grab the SE corner at world (200,130), drag, then CANCEL.
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    t.onPointerMove(ptr('pointermove', 300, 200), { x: 300, y: 200 }, RECT);
    await t.onPointerUp(ptr('pointercancel', 300, 200));

    expect(commits).toEqual([]);
    expect(captures).toEqual([]);
    // Node snaps back to its pre-gesture transform (never committed).
    expect(graph.getNode('a')!.components.transform).toMatchObject({
      x: 100,
      y: 50,
      width: 100,
      height: 80,
    });
    expect(getPresence()).toBeNull();
  });

  it('a bare handle-click (down then up, no move) commits nothing', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
      }),
      id: 'a',
    });

    const { ctx, commits, getPresence, captures } = makeCtx(
      graph,
      new Set(['a']),
    );
    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 200, 90), { x: 200, y: 90 }, RECT);
    await t.onPointerUp(ptr('pointerup', 200, 90));

    // No preview → no atomic → no undo entry; the begin() seed is cleared.
    expect(commits).toEqual([]);
    expect(captures).toEqual([]);
    expect(getPresence()).toBeNull();
    expect(graph.getNode('a')!.components.transform).toMatchObject({
      x: 100,
      y: 50,
      width: 100,
      height: 80,
    });
  });

  it.each([
    { mode: 'resize', type: 'rect', expectedLabel: 'Resize' },
    // A group scales on a plain handle drag.
    { mode: 'scale', type: 'group', expectedLabel: 'Scale' },
  ] as const)(
    'an out-and-back $mode preserves commit semantics without capturing properties',
    async ({ type, expectedLabel }) => {
      const mod = false;
      const graph = createStandaloneSceneGraph();
      graph.addNode({
        ...createNode(type, {
          transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
        }),
        id: 'a',
      });
      const before = structuredClone(graph.getNode('a'));
      const { ctx, commits, captures, getPresence } = makeCtx(
        graph,
        new Set(['a']),
      );
      const interaction = new TransformInteraction(ctx);

      interaction.onPointerDown(
        ptr('pointerdown', 200, 130, mod),
        { x: 200, y: 130 },
        RECT,
      );
      interaction.onPointerMove(
        ptr('pointermove', 260, 180, mod),
        { x: 260, y: 180 },
        RECT,
      );
      interaction.onPointerMove(
        ptr('pointermove', 200, 130, mod),
        { x: 200, y: 130 },
        RECT,
      );
      await interaction.onPointerUp(ptr('pointerup', 200, 130, mod));

      expect(commits).toEqual([expectedLabel]);
      expect(captures).toEqual([]);
      expect(graph.getNode('a')).toEqual(before);
      expect(getPresence()).toBeNull();
    },
  );
});

describe('TransformInteraction commit — transform write precision policy', () => {
  it.each(['line', 'arrow'] as const)(
    'preserves exact canonical %s geometry through an endpoint drag',
    async (type) => {
      const graph = createStandaloneSceneGraph();
      const start = { x: 10.25, y: 20.75 };
      const end = { x: 110.75, y: 80.25 };
      const geometry = canonicalLinearSegment(start, end);
      graph.addNode({
        ...createNode(type, {
          transform: geometry.transform,
          points: { points: geometry.points },
        }),
        id: 'linear',
      });

      const { ctx, commits, getPresence } = makeCtx(graph, new Set(['linear']));
      const interaction = new TransformInteraction(ctx);
      const lengthDelta = 25.375;
      const unit = {
        x: (end.x - start.x) / geometry.transform.width,
        y: (end.y - start.y) / geometry.transform.width,
      };
      const target = {
        x: end.x + unit.x * lengthDelta,
        y: end.y + unit.y * lengthDelta,
      };
      // HAND-DERIVED, from the fixture's own geometry rather than from any
      // resize implementation. An oracle that called one would pin this to
      // whichever routine happens to run the gesture today, and would go on
      // agreeing with it after both had drifted.
      //
      // `canonicalLinearSegment` lays the segment's local points on its
      // horizontal centre line, at x = 0 and x = width, so the WEST-edge
      // midpoint of the element's box is exactly `start` — and that is the point
      // an end-point drag holds still. A lone element's box is drawn turned
      // with it, so a drag ALONG the segment lengthens it by exactly that much
      // and leaves its angle and its 1px height alone:
      //
      //     width'  = width + lengthDelta
      //     centre' = start + (width'/2)·(cos θ, sin θ)
      //     origin' = centre' − (width'/2, height/2)
      const radians = (geometry.transform.rotation * Math.PI) / 180;
      const grownWidth = geometry.transform.width + lengthDelta;
      const expected = {
        width: grownWidth,
        height: geometry.transform.height,
        x: start.x + (grownWidth / 2) * Math.cos(radians) - grownWidth / 2,
        y:
          start.y +
          (grownWidth / 2) * Math.sin(radians) -
          geometry.transform.height / 2,
      };

      expect(
        interaction.onPointerDown(ptr('pointerdown', end.x, end.y), end, RECT),
      ).toBe(true);
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y),
        target,
        RECT,
      );

      const preview = (
        getPresence() as {
          overrides: Map<string, { transform?: typeof geometry.transform }>;
        }
      ).overrides.get('linear')!.transform!;
      expect(preview.x).toBeCloseTo(expected.x, 12);
      expect(preview.y).toBeCloseTo(expected.y, 12);
      expect(preview.width).toBeCloseTo(expected.width, 12);
      expect(preview.height).toBeCloseTo(expected.height, 12);

      await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

      expect(commits).toEqual(['Move endpoint']);
      const updated = graph.getNode('linear')!;
      expect(updated.components.transform.x).toBeCloseTo(expected.x, 12);
      expect(updated.components.transform.y).toBeCloseTo(expected.y, 12);
      expect(updated.components.transform.width).toBeCloseTo(
        expected.width,
        12,
      );
      expect(updated.components.transform.height).toBeCloseTo(
        expected.height,
        12,
      );
      const points = updated.components.points?.points;
      if (!points || !points[0] || !points[1]) {
        throw new Error('Canonical linear geometry must keep two endpoints');
      }
      expect(points[1][0]).toBeCloseTo(expected.width, 12);
      const affine = nodeLocalAffine(updated);
      const visibleStart = mapAffinePoint(affine, {
        x: points[0][0],
        y: points[0][1],
      });
      const visibleEnd = mapAffinePoint(affine, {
        x: points[1][0],
        y: points[1][1],
      });
      expect(visibleStart.x).toBeCloseTo(start.x, 10);
      expect(visibleStart.y).toBeCloseTo(start.y, 10);
      expect(visibleEnd.x).toBeCloseTo(target.x, 10);
      expect(visibleEnd.y).toBeCloseTo(target.y, 10);
    },
  );

  it.each(['line', 'arrow'] as const)(
    'preserves exact canonical %s transforms through rotation',
    async (type) => {
      const graph = createStandaloneSceneGraph();
      const geometry = canonicalLinearSegment(
        { x: 18.25, y: 31.75 },
        { x: 137.5, y: 92.125 },
      );
      graph.addNode({
        ...createNode(type, {
          transform: geometry.transform,
          points: { points: geometry.points },
        }),
        id: 'linear',
      });
      const { ctx, commits, getPresence } = makeCtx(graph, new Set(['linear']));
      const interaction = new TransformInteraction(ctx);
      const affine = nodeLocalAffine(graph.getNode('linear')!);
      const center = mapAffinePoint(affine, {
        x: geometry.transform.width / 2,
        y: geometry.transform.height / 2,
      });
      const nw = mapAffinePoint(affine, {
        x: 0,
        y: geometry.transform.height / 2,
      });
      const outward = { x: nw.x - center.x, y: nw.y - center.y };
      const outwardLength = Math.hypot(outward.x, outward.y);
      const startCursor = {
        x: nw.x + (outward.x / outwardLength) * 17,
        y: nw.y + (outward.y / outwardLength) * 17,
      };
      const startAngle = Math.atan2(
        startCursor.y - center.y,
        startCursor.x - center.x,
      );
      const sweptDeg = 17.35;
      const targetAngle = startAngle + (sweptDeg * Math.PI) / 180;
      const radius = Math.hypot(
        startCursor.x - center.x,
        startCursor.y - center.y,
      );
      const target = {
        x: center.x + Math.cos(targetAngle) * radius,
        y: center.y + Math.sin(targetAngle) * radius,
      };
      /**
       * Hand-derived, NOT taken from the routine this path replaced — an oracle
       * that calls the old implementation pins the new one to it and can only
       * ever agree.
       *
       * A lone element is a one-member scope, so the pivot the gesture derives
       * is the centre of that member's own box. Turning a box about its own
       * centre moves the centre nowhere, and `x`/`y` are the origin the size
       * extends from BEFORE rotation is applied about that centre — so the
       * stored origin is untouched and only the angle moves, by exactly the
       * swept amount (no Shift, so nothing snaps).
       */
      const expected = {
        x: geometry.transform.x,
        y: geometry.transform.y,
        rotation: geometry.transform.rotation + sweptDeg,
      };

      expect(
        interaction.onPointerDown(
          ptr('pointerdown', startCursor.x, startCursor.y),
          startCursor,
          RECT,
        ),
      ).toBe(true);
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y),
        target,
        RECT,
      );

      const preview = (
        getPresence() as {
          overrides: Map<string, { transform?: typeof geometry.transform }>;
        }
      ).overrides.get('linear')!.transform!;
      expect(preview.x).toBeCloseTo(expected.x, 12);
      expect(preview.y).toBeCloseTo(expected.y, 12);
      expect(preview.width).toBeCloseTo(geometry.transform.width, 12);
      expect(preview.height).toBeCloseTo(geometry.transform.height, 12);
      expect(preview.rotation).toBeCloseTo(expected.rotation, 12);

      await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

      expect(commits).toEqual(['Rotate']);
      const updated = graph.getNode('linear')!;
      expect(updated.components.transform.x).toBeCloseTo(expected.x, 12);
      expect(updated.components.transform.y).toBeCloseTo(expected.y, 12);
      expect(updated.components.transform.width).toBeCloseTo(
        geometry.transform.width,
        12,
      );
      expect(updated.components.transform.height).toBeCloseTo(
        geometry.transform.height,
        12,
      );
      expect(updated.components.transform.rotation).toBeCloseTo(
        expected.rotation,
        12,
      );
      expect(updated.components.points).toEqual({ points: geometry.points });
      const [first, second] = updated.components.points!.points;
      expect(
        Math.hypot(second![0] - first![0], second![1] - first![1]),
      ).toBeCloseTo(updated.components.transform.width, 12);
    },
  );

  it('retains integer rounding for ordinary rectangle resize writes', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
      }),
      id: 'rect',
    });
    const { ctx, getPresence } = makeCtx(graph, new Set(['rect']));
    const interaction = new TransformInteraction(ctx);
    const target = { x: 225.4, y: 90 };

    interaction.onPointerDown(
      ptr('pointerdown', 200, 90),
      { x: 200, y: 90 },
      RECT,
    );
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const preview = (
      getPresence() as {
        overrides: Map<string, { transform?: { width: number } }>;
      }
    ).overrides.get('rect')!.transform!;
    expect(preview.width).toBe(125);

    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    expect(graph.getNode('rect')!.components.transform.width).toBe(125);
  });
});

describe('TransformInteraction commit — entire selection edges', () => {
  it.each([
    {
      grab: [200, 70],
      end: [250, 70],
      want: { x: 100, y: 50, width: 150, height: 80 },
    },
    {
      grab: [100, 70],
      end: [50, 70],
      want: { x: 50, y: 50, width: 150, height: 80 },
    },
    {
      grab: [130, 50],
      end: [130, 20],
      want: { x: 100, y: 20, width: 100, height: 110 },
    },
    {
      grab: [170, 130],
      end: [170, 170],
      want: { x: 100, y: 50, width: 100, height: 120 },
    },
  ])(
    'commits edge resize away from a midpoint at $grab',
    async ({ grab, end, want }) => {
      const graph = createStandaloneSceneGraph();
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
        }),
        id: 'a',
      });
      const { ctx, commits } = makeCtx(graph, new Set(['a']));
      const interaction = new TransformInteraction(ctx);
      const from = { x: grab[0]!, y: grab[1]! };
      const to = { x: end[0]!, y: end[1]! };
      expect(
        interaction.onPointerDown(
          ptr('pointerdown', from.x, from.y),
          from,
          RECT,
        ),
      ).toBe(true);
      interaction.onPointerMove(ptr('pointermove', to.x, to.y), to, RECT);
      await interaction.onPointerUp(ptr('pointerup', to.x, to.y));
      expect(graph.getNode('a')!.components.transform).toMatchObject(want);
      expect(commits).toEqual(['Resize']);
    },
  );
});

describe('TransformInteraction — Shift endpoint angles', () => {
  function setup(
    type: 'line' | 'arrow',
    index: 0 | 1,
    parentRotation?: number,
  ) {
    const graph = createStandaloneSceneGraph();
    const fixed = { x: 100, y: 100 };
    const moving = { x: 200, y: 100 };
    let start = index === 0 ? moving : fixed;
    let end = index === 0 ? fixed : moving;
    let parentId: string | undefined;
    if (parentRotation !== undefined) {
      const parent = {
        ...createNode('frame', {
          transform: {
            x: 0,
            y: 0,
            width: 400,
            height: 400,
            rotation: parentRotation,
          },
        }),
        id: 'parent',
      };
      graph.addNode(parent);
      parentId = parent.id;
      const toParent = invertAffine(nodeLocalAffine(parent));
      start = mapAffinePoint(toParent, start);
      end = mapAffinePoint(toParent, end);
    }
    const geometry = canonicalLinearSegment(start, end);
    graph.addNode(
      {
        ...createNode(type, {
          transform: geometry.transform,
          points: { points: geometry.points },
        }),
        id: 'linear',
      },
      parentId,
    );
    const h = makeCtx(graph, new Set(['linear']));
    const interaction = new TransformInteraction(h.ctx);
    expect(
      interaction.onPointerDown(
        ptr('pointerdown', moving.x, moving.y),
        moving,
        RECT,
      ),
    ).toBe(true);
    return { ...h, graph, interaction, moving, fixed };
  }

  function ends(graph: ReturnType<typeof createStandaloneSceneGraph>) {
    const node = graph.getNode('linear')!;
    const affine = nodeWorldAffine(graph, node.id);
    return node.components.points!.points.map(([x, y]) =>
      mapAffinePoint(affine, { x, y }),
    );
  }

  it.each(
    (['line', 'arrow'] as const).flatMap((type) =>
      ([0, 1] as const).flatMap((index) =>
        [
          [12, 0],
          [33, 45],
          [78, 90],
          [122, 135],
          [168, 180],
          [-145, -135],
          [-81, -90],
          [-33, -45],
        ].map(([rawAngle, angle]) => ({
          type,
          index,
          rawAngle: rawAngle!,
          angle: angle!,
        })),
      ),
    ),
  )(
    'snaps $type endpoint $index to $angle degrees around the fixed endpoint',
    async ({ type, index, rawAngle, angle }) => {
      const h = setup(type, index);
      const target = {
        x: 100 + 100 * Math.cos((rawAngle * Math.PI) / 180),
        y: 100 + 100 * Math.sin((rawAngle * Math.PI) / 180),
      };
      h.interaction.onPointerMove(
        ptr('pointermove', target.x, target.y, false, true),
        target,
        RECT,
      );
      await h.interaction.onPointerUp(
        ptr('pointerup', target.x, target.y, false, true),
      );
      const points = ends(h.graph);
      const moved = points[index]!;
      const fixed = points[1 - index]!;
      expect(moved.x).toBeCloseTo(
        100 + 100 * Math.cos((angle * Math.PI) / 180),
        8,
      );
      expect(moved.y).toBeCloseTo(
        100 + 100 * Math.sin((angle * Math.PI) / 180),
        8,
      );
      expect(fixed.x).toBeCloseTo(100, 8);
      expect(fixed.y).toBeCloseTo(100, 8);
      // Returning to the original segment is a no-op, with no undo entry.
      expect(h.commits).toEqual(angle === 0 ? [] : ['Move endpoint']);
    },
  );

  it('handles stationary Shift press and release through the shared modifier subscription', async () => {
    const h = setup('arrow', 1);
    const target = { x: 180, y: 160 };
    h.interaction.onPointerMove(ptr('pointermove', 180, 160), target, RECT);
    const preview = () =>
      (
        h.getPresence() as {
          overrides: Map<string, { transform: { rotation: number } }>;
        }
      ).overrides.get('linear')!.transform.rotation;
    h.emitShift(true);
    expect(preview()).toBeCloseTo(45, 10);
    h.emitShift(false);
    expect(preview()).toBeCloseTo(36.86989764584402, 10);
    h.emitShift(true);
    await h.interaction.onPointerUp(ptr('pointerup', 180, 160, false, true));
    expect(
      h.graph.getNode('linear')!.components.transform.rotation,
    ).toBeCloseTo(45, 10);
    expect(h.keydowns.size).toBe(0);
    expect(h.keyups.size).toBe(0);
  });

  it('constrains in canvas space inside a rotated parent', async () => {
    const h = setup('line', 1, 30);
    const target = { x: 180, y: 160 };
    h.interaction.onPointerMove(
      ptr('pointermove', 180, 160, false, true),
      target,
      RECT,
    );
    await h.interaction.onPointerUp(ptr('pointerup', 180, 160, false, true));
    const points = ends(h.graph);
    expect(points[0]!.x).toBeCloseTo(100, 8);
    expect(points[0]!.y).toBeCloseTo(100, 8);
    expect(points[1]!.x).toBeCloseTo(170.71067811865476, 8);
    expect(points[1]!.y).toBeCloseTo(170.71067811865476, 8);
  });

  it.each(['pointercancel', 'destroy'] as const)(
    'cancels a constrained endpoint on %s',
    async (reason) => {
      const h = setup('line', 0);
      const target = { x: 180, y: 160 };
      h.interaction.onPointerMove(
        ptr('pointermove', 180, 160, false, true),
        target,
        RECT,
      );
      if (reason === 'destroy') h.interaction.destroy();
      else await h.interaction.onPointerUp(ptr('pointercancel', 180, 160));
      expect(ends(h.graph)).toEqual([h.moving, h.fixed]);
      expect(h.commits).toEqual([]);
      expect(h.keydowns.size).toBe(0);
      expect(h.keyups.size).toBe(0);
      expect(h.getPresence()).toBeNull();
    },
  );
});
