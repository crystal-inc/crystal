import { perCornerValue } from '@repo/shared';
/**
 * Corner-handle gestures operate from projected chrome geometry; there is no
 * dedicated corner-radius painter — `getPlugin('cornerRadius')` resolves to
 * undefined. `CornerRadiusInteraction` must still start (and commit) a
 * corner-radius gesture on a handle grab, by sourcing the handle geometry from
 * the engine context instead of a painter plugin.
 *
 * BUG#4: dragging a flipped node's corner handle must write the radius to the
 * STORED corner whose rounding paints at the grabbed VISUAL corner.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import { CornerRadiusInteraction } from '../../src/interactions/gestures/CornerRadiusInteraction';
import { buildCornerRadiusHitHandles } from '../../src/interactions/helpers/selectionHitGeometry';

function setup(flipHorizontal = false) {
  const graph = createStandaloneSceneGraph();
  // A 200×200 rect at world (0,0) — well above CORNER_RADIUS_MIN_SIZE at scale 1.
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, flipHorizontal, rotation: 0 },
    }),
    id: 'a',
  });
  const selectedIds = new Set<string>(['a']);
  let localPresence: GesturePresence | null = null;
  const commits: { label: string }[] = [];

  const state = {
    getGraph: () => graph,
    getSelection: () => ({
      selectedIds,
      hoveredId: null,
      dropTargetFrameId: null,
    }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    commit: (label: string, fn: (scene: typeof graph) => void) => {
      commits.push({ label });
      fn(graph);
      return Promise.resolve();
    },
    updateComponent: (id: string, key: string, patch: Record<string, unknown>) =>
      graph.updateComponent(id, key as never, patch as never),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => localPresence,
      setLocalPresence: (p: GesturePresence | null) => {
        localPresence = p;
      },
    },
    // The fork's plugin set: NO 'cornerRadius' renderer.
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext;

  return {
    ctx,
    graph: graph as unknown as SceneGraph,
    getPresence: () => localPresence,
    commits,
  };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function pe(type: string, screenX: number, screenY: number): PointerEvent {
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

describe('CornerRadiusInteraction under the fork (BUG#1)', () => {
  it('starts a gesture from projected corner-handle geometry', () => {
    const { ctx } = setup();
    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    const tl = handles.find((h) => h.cornerIndex === 0)!;

    const interaction = new CornerRadiusInteraction(ctx);
    const started = interaction.onPointerDown(pe('pointerdown', tl.screenX, tl.screenY), { x: 0, y: 0 }, RECT);
    expect(started).toBe(true);
    expect(interaction.isActive).toBe(true);
    // The live preview carries the 'corner-radius' kind — written on the first
    // pointermove, when the node live-edit projection pushes the override to presence
    // (the render-core bridge dispatches set_modifier_corner off this kind).
    interaction.onPointerMove(pe('pointermove', 40, 40), { x: 40, y: 40 }, RECT);
    expect(ctx.presence.getLocalPresence()?.kind).toBe('corner-radius');
  });

  it('does not start when the grab misses every handle', () => {
    const { ctx } = setup();
    const interaction = new CornerRadiusInteraction(ctx);
    // Box center — far from any corner handle.
    const started = interaction.onPointerDown(pe('pointerdown', 100, 100), { x: 0, y: 0 }, RECT);
    expect(started).toBe(false);
    expect(interaction.isActive).toBe(false);
  });

  it('commits a rounded corner on pointerup (drag from TL toward center)', async () => {
    const { ctx, graph, commits } = setup();
    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    const tl = handles.find((h) => h.cornerIndex === 0)!;

    const interaction = new CornerRadiusInteraction(ctx);
    interaction.onPointerDown(pe('pointerdown', tl.screenX, tl.screenY), { x: 0, y: 0 }, RECT);
    // Drag inward toward the center (40,40 world ≈ screen at scale 1).
    interaction.onPointerMove(pe('pointermove', 40, 40), { x: 40, y: 40 }, RECT);
    await interaction.onPointerUp(pe('pointerup', 40, 40));

    expect(commits.some((c) => c.label === 'Corner radius')).toBe(true);
    const committed = graph.getNode('a')!.components.cornerRadius?.cornerRadius;
    // A non-zero radius was written; presence cleared on commit.
    expect(committed?.kind).toBe('uniform');
    if (committed?.kind === 'uniform') expect(committed.value).toBeGreaterThan(0);
    expect(ctx.presence.getLocalPresence()).toBeNull();
  });
});

describe('CornerRadiusInteraction flip mapping (BUG#4 end-to-end)', () => {
  it('grabbing the VISUAL top-right of a flipped node writes the STORED top-left radius', async () => {
    const { ctx, graph } = setup(true);
    // Start from per-corner mode so the write stays per-corner (not uniform).
    graph.updateComponent('a', 'cornerRadius', {
      cornerRadius: perCornerValue({ topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 }),
    });

    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    // Box-corner index 1 = visual TOP-RIGHT (right half of the box).
    const visualTR = handles.find((h) => h.cornerIndex === 1)!;
    expect(visualTR.screenX).toBeGreaterThan(100);

    const interaction = new CornerRadiusInteraction(ctx);
    interaction.onPointerDown(pe('pointerdown', visualTR.screenX, visualTR.screenY), { x: 0, y: 0 }, RECT);
    interaction.onPointerMove(pe('pointermove', 160, 40), { x: 160, y: 40 }, RECT);
    await interaction.onPointerUp(pe('pointerup', 160, 40));

    const committed = graph.getNode('a')!.components.cornerRadius?.cornerRadius;
    expect(committed?.kind).toBe('per-corner');
    // Flipped: the visual TR maps to the STORED top-left — that's the radius
    // the fill paints at the visual top-right.
    if (committed?.kind !== 'per-corner') throw new Error('expected per-corner radius');
    expect(committed.values.topLeft).toBeGreaterThan(0);
    // The stored top-right value stays untouched.
    expect(committed.values.topRight).toBe(0);
  });
});
