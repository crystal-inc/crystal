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
 * (0,0) 50×40. `containerType` picks group (scale-on-resize) vs frame (plain
 * resize) — same geometry so the two cases are directly comparable.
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
    ...createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 40, rotation: 0 } }),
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

/** The container starts 100×80 and its only child 50×40 — deliberately
 *  different aspect ratios, so a single shared factor is the only thing that can
 *  keep all four numbers in step. */
const CONTAINER = { width: 100, height: 80 };
const CHILD = { width: 50, height: 40 };

describe('TransformInteraction — group scales its contents on a plain box-drag', () => {
  it('forces scale mode and grows the group box and its child by ONE factor', () => {
    const { ctx, getPresence } = setup('group');
    const t = new TransformInteraction(ctx);

    // Grab the se corner at world (200,130). No modifier held.
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    // Drag +90,+90 — a diagonal, so both axes are pushed and the coupling has
    // something to choose between.
    t.onPointerMove(ptr('pointermove', 290, 220), { x: 290, y: 220 }, RECT);

    const p = getPresence()!;
    // Plain box-drag on a group is forced to SCALE (not resize).
    expect(p.kind).toBe('scale');

    const container = p.overrides.get('c')!.transform!;
    const child = p.overrides.get('k')!.transform!;
    const factor = container.width / CONTAINER.width;

    // Not vacuous: the drag really did grow the box.
    expect(factor).toBeGreaterThan(1.5);
    // ONE factor, both axes — that is what makes it a scale rather than a
    // resize, whichever axis the diagonal drag chose to take it from.
    expect(container.height / CONTAINER.height).toBeCloseTo(factor, 1);
    // And the whole subtree rides on the same factor.
    expect(child.width / CHILD.width).toBeCloseTo(factor, 1);
    expect(child.height / CHILD.height).toBeCloseTo(factor, 1);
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
