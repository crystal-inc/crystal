/**
 * TransformInteraction — a group SCALES its contents on a plain box-drag.
 *
 * A group is `constrainsChildren: false` (constraint-less). On a plain corner
 * drag (no modifier) the gesture must FORCE `mode = 'scale'` for a single such
 * container, which carries the whole subtree (the group's box AND its
 * descendants, gathered by `carrySubtrees` via `scalesDescendants` = true) live
 * in presence. A frame (`constrainsChildren: true`) stays a plain resize: only
 * its own box changes, its children are untouched during the drag.
 *
 * Data-driven: the force reads `getParentingConfig(node).constrainsChildren` —
 * no `node.type ===` branch.
 *
 * WHAT THIS PINS AND WHAT THE DEDICATED REGRESSION PINS. One factor drives both
 * axes and the subtree rides on it — the whole group grows by the same amount,
 * in step. TRN-SCALE-001 directly measured that a diagonal drag takes the axis
 * pushed hardest in ratio terms; the exact asymmetric result is locked through
 * the real Cmd-drag in `TransformInteraction.scopeScale.test.ts`. This file
 * retains the complementary group/subtree relationship oracle.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache, type Point } from '@repo/engine/geometry';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
} from '../../src/core/effectiveTransform';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';

interface TransformOverride {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipHorizontal?: boolean;
}
interface PresenceOverride {
  transform?: TransformOverride;
}
interface Presence {
  kind: string;
  overrides: Map<string, PresenceOverride>;
}

/**
 * Seed one container at world (100,50) 100×80 with a single child at local
 * (12,9) 50×40. `containerType` picks group (scale-on-resize) vs frame (plain
 * resize) — same geometry so the two cases are directly comparable.
 *
 * The child sits OFF its container's origin, which is the point the corner drag
 * below holds still: at (0,0) its position would be a fixed point of every
 * candidate implementation and could not tell them apart.
 */
function setup(containerType: 'group' | 'frame') {
  const graph = createStandaloneSceneGraph();
  const container = {
    ...createNode(containerType, {
      transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
    }),
    id: 'c',
  };
  graph.addNode(container);
  const child = {
    ...createNode('rect', {
      transform: { x: CHILD.x, y: CHILD.y, width: CHILD.width, height: CHILD.height, rotation: 0 },
    }),
    id: 'k',
  };
  graph.addNode(child, 'c');

  const selectedIds = new Set<string>(['c']);
  let lastPresence: Presence | null = null;

  const state = {
    getGraph: () => graph,
    getSelection: () => ({
      selectedIds,
      hoveredId: null,
      dropTargetFrameId: null,
    }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: {
      onKeydown: () => () => {},
      onKeyup: () => () => {},
    },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      setLocalPresence: (p: Presence | null) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) => (name === 'snap' ? { setGuides: vi.fn(), clearGuides: vi.fn() } : undefined),
  } as unknown as SharedEngineContext;

  return { graph, selectedIds, ctx, getPresence: () => lastPresence };
}

/**
 * TRN-SCALE-002's measured fixture. The children touch opposite corners in the
 * group's local frame but leave a lopsided world AABB once the group turns.
 */
const ROTATED_GROUP = {
  x: 1400,
  y: 2500,
  width: 380,
  height: 300,
  rotation: 37,
};
const ROTATED_CHILDREN = [
  { id: 'k', x: 0, y: 0, width: 90, height: 50 },
  { id: 'large', x: 310, y: 170, width: 70, height: 130 },
] as const;
const ROTATED_FACTOR = 1.4;

function setupRotatedGroup() {
  const fixture = setup('group');
  fixture.graph.updateComponent('c', 'transform', ROTATED_GROUP);
  const [small, large] = ROTATED_CHILDREN;
  fixture.graph.updateComponent('k', 'transform', {
    x: small.x,
    y: small.y,
    width: small.width,
    height: small.height,
    rotation: 0,
  });
  fixture.graph.addNode({
    ...createNode('rect', {
      transform: {
        x: large.x,
        y: large.y,
        width: large.width,
        height: large.height,
        rotation: 0,
      },
    }),
    id: large.id,
  }, 'c');
  return fixture;
}

/** Independent oracle: plain scalar trig, never production selection geometry. */
function fixturePoint(local: Point): Point {
  const radians = (ROTATED_GROUP.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const centre = {
    x: ROTATED_GROUP.x + ROTATED_GROUP.width / 2,
    y: ROTATED_GROUP.y + ROTATED_GROUP.height / 2,
  };
  const dx = local.x - ROTATED_GROUP.width / 2;
  const dy = local.y - ROTATED_GROUP.height / 2;
  return {
    x: centre.x + dx * cos - dy * sin,
    y: centre.y + dx * sin + dy * cos,
  };
}

function scaleAbout(point: Point, fixed: Point): Point {
  return {
    x: fixed.x + ROTATED_FACTOR * (point.x - fixed.x),
    y: fixed.y + ROTATED_FACTOR * (point.y - fixed.y),
  };
}

function fixtureChildCorners(): Point[][] {
  return ROTATED_CHILDREN.map((child) => [
    fixturePoint({ x: child.x, y: child.y }),
    fixturePoint({ x: child.x + child.width, y: child.y }),
    fixturePoint({ x: child.x + child.width, y: child.y + child.height }),
    fixturePoint({ x: child.x, y: child.y + child.height }),
  ]);
}

function pointSetCentre(points: readonly Point[]): Point {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
}

function expectPointWithin(
  received: Point,
  expected: Point,
  tolerance = 0.75,
): void {
  expect(Math.abs(received.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(received.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

function visibleHandle(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
  ctx: SharedEngineContext,
  position: 'nw' | 'se',
): Point {
  const geometry = buildSelectionHitGeometry({
    selectedIds,
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
    viewport: { x: 0, y: 0, scale: 1 },
    editingNodeId: null,
    hoveredId: null,
  });
  const handle = geometry.handles.find(
    (candidate) => candidate.position === position,
  );
  if (!handle) throw new Error(`selection advertises no ${position} handle`);
  return { x: handle.screenX, y: handle.screenY };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function ptr(type: string, screenX: number, screenY: number): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

/** The container starts 100×80 and its only child 50×40 at local (12,9) —
 *  deliberately different aspect ratios and an off-origin child, so a single
 *  shared factor is the only thing that can keep all six numbers in step. */
const CONTAINER = { width: 100, height: 80 };
const CHILD = { x: 12, y: 9, width: 50, height: 40 };

/** The drag below. */
const DRAG = { x: 90, y: 90 };

/**
 * The two factors the drag implies, one per axis.
 *
 * The authorized strongest-ratio rule lands on the bracket's upper end. This
 * relationship test keeps both bounds because its purpose is to catch a delta
 * arriving doubled or halved; the exact coupling decision has its own measured
 * asymmetric engine and real-gesture regressions.
 */
const AXIS_FACTORS = [
  (CONTAINER.width + DRAG.x) / CONTAINER.width, // 1.9
  (CONTAINER.height + DRAG.y) / CONTAINER.height, // 2.125
];

/** A group's transform write policy snaps its box to whole pixels, so a width
 *  read back out sits within half a pixel of the one the geometry produced. */
const WRITE_ROUNDING = 0.5;
const MIN_WIDTH = CONTAINER.width * Math.min(...AXIS_FACTORS) - WRITE_ROUNDING;
const MAX_WIDTH = CONTAINER.width * Math.max(...AXIS_FACTORS) + WRITE_ROUNDING;

describe('TransformInteraction — group scales its contents on a plain box-drag', () => {
  it('scales a turned lopsided group from the published frame corner', () => {
    const { graph, selectedIds, ctx, getPresence } = setupRotatedGroup();
    const fixed = visibleHandle(graph, selectedIds, ctx, 'nw');
    const grab = visibleHandle(graph, selectedIds, ctx, 'se');
    expectPointWithin(fixed, fixturePoint({ x: 0, y: 0 }), 1e-9);
    expectPointWithin(
      grab,
      fixturePoint({ x: ROTATED_GROUP.width, y: ROTATED_GROUP.height }),
      1e-9,
    );

    const originalCorners = fixtureChildCorners();
    const publishedCentre = {
      x: ROTATED_GROUP.x + ROTATED_GROUP.width / 2,
      y: ROTATED_GROUP.y + ROTATED_GROUP.height / 2,
    };
    const childAabbCentre = pointSetCentre(originalCorners.flat());
    expect(
      Math.hypot(
        publishedCentre.x - childAabbCentre.x,
        publishedCentre.y - childAabbCentre.y,
      ),
    ).toBeGreaterThan(5);

    const localDrag = {
      x: ROTATED_GROUP.width * (ROTATED_FACTOR - 1),
      y: ROTATED_GROUP.height * (ROTATED_FACTOR - 1),
    };
    const radians = (ROTATED_GROUP.rotation * Math.PI) / 180;
    const delta = {
      x: localDrag.x * Math.cos(radians) - localDrag.y * Math.sin(radians),
      y: localDrag.x * Math.sin(radians) + localDrag.y * Math.cos(radians),
    };
    const target = { x: grab.x + delta.x, y: grab.y + delta.y };
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );

    const presence = getPresence()!;
    expect(presence.kind).toBe('scale');
    expectPointWithin(visibleHandle(graph, selectedIds, ctx, 'nw'), fixed);

    const groupResult = presence.overrides.get('c')!.transform!;
    expectPointWithin(
      {
        x: groupResult.x + groupResult.width / 2,
        y: groupResult.y + groupResult.height / 2,
      },
      scaleAbout(publishedCentre, fixed),
    );

    ROTATED_CHILDREN.forEach((child, childIndex) => {
      const actual = getEffectiveWorldCorners(
        graph,
        new WorldTransformCache(),
        ctx.presence,
        child.id,
        createEffectiveTransformFrame(ctx.presence.getLocalPresence()),
      );
      if (!actual) throw new Error(`${child.id} has no live world corners`);
      const expected = originalCorners[childIndex]!.map((corner) =>
        scaleAbout(corner, fixed),
      );
      actual.forEach((corner, cornerIndex) => {
        expectPointWithin(corner, expected[cornerIndex]!);
      });
    });
  });

  it('forces scale mode and grows the group box and its child by ONE factor', () => {
    const { ctx, getPresence } = setup('group');
    const t = new TransformInteraction(ctx);

    // Grab the se corner at world (200,130). No modifier held.
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    // A diagonal drag, so both axes are pushed and the coupling has something to
    // choose between.
    t.onPointerMove(
      ptr('pointermove', 200 + DRAG.x, 130 + DRAG.y),
      { x: 200 + DRAG.x, y: 130 + DRAG.y },
      RECT,
    );

    const p = getPresence()!;
    // Plain box-drag on a group is forced to SCALE (not resize).
    expect(p.kind).toBe('scale');

    const container = p.overrides.get('c')!.transform!;
    const child = p.overrides.get('k')!.transform!;
    const factor = container.width / CONTAINER.width;

    // The box grew by one of the two factors the drag implies, or by a blend of
    // them — bounded on BOTH sides, so a delta that arrived doubled or halved
    // fails here rather than passing as "bigger than before".
    expect(container.width).toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(container.width).toBeLessThanOrEqual(MAX_WIDTH);
    // ONE factor, both axes — that is what makes it a scale rather than a
    // resize, whichever axis the diagonal drag chose to take it from.
    expect(container.height / CONTAINER.height).toBeCloseTo(factor, 1);
    // And the whole subtree rides on the same factor — its size AND its place
    // inside the container, which is measured from the container's origin
    // because that is the corner this drag holds still.
    expect(child.width / CHILD.width).toBeCloseTo(factor, 1);
    expect(child.height / CHILD.height).toBeCloseTo(factor, 1);
    expect((child.x - container.x) / CHILD.x).toBeCloseTo(factor, 1);
    expect((child.y - container.y) / CHILD.y).toBeCloseTo(factor, 1);
  });

  it('control: a frame stays a plain resize — child untouched during the drag', () => {
    const { ctx, getPresence } = setup('frame');
    const t = new TransformInteraction(ctx);

    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    t.onPointerMove(ptr('pointermove', 290, 220), { x: 290, y: 220 }, RECT);

    const p = getPresence()!;
    // A frame (constrainsChildren: true) is NOT forced to scale.
    expect(p.kind).toBe('resize');
    // Only the frame's own box changed; the child gets NO override.
    expect(p.overrides.get('c')).toBeDefined();
    expect(p.overrides.get('k')).toBeUndefined();
  });
});
