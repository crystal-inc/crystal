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
 * WHAT THIS PINS AND WHAT IT DELIBERATELY DOES NOT. The rule is that one factor
 * drives both axes and the subtree rides on it — the whole group grows by the
 * same amount, in step. Which factor a DIAGONAL drag picks is a different
 * question and is NOT measured: the scale gesture used to blend both axes
 * (`(w + h + dx + dy) / (w + h)`, giving exactly 2 for this fixture's drag) and
 * now takes the axis the user pushed hardest in ratio terms, which is what the
 * resize gesture has always done. The audit says nothing about either, so this
 * file asserts the relationship rather than a number that would only be
 * restating whichever rule is in force.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';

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

  return { ctx, getPresence: () => lastPresence };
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
 * Both candidate coupling rules land inside this bracket and no third rule does:
 * the blend the deleted scale gesture used, `(w + h + dx + dy) / (w + h)`, is a
 * weighted mean of the two and therefore between them, and `resizeScope`'s
 * uniform coupling picks one of them outright. Asserting the BRACKET rather than
 * a value leaves the unmeasured question open (see the header) while still
 * failing a delta bug — a factor of 3 from a doubled drag is outside it.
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
