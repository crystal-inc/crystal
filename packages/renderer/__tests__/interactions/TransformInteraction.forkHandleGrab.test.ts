/**
 * Handle grabs under render-core use projected selection geometry; there is no
 * selection painter plugin — the `'selection'` plugin name resolves to the
 * `SelectionHandler` (no `hitTestHandles`). TransformInteraction must STILL start
 * a resize/rotate gesture on a handle grab, by sourcing the handle geometry from
 * the engine context (render-agnostic) instead of `getPlugin('selection')`.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';

function setup() {
  const graph = createStandaloneSceneGraph();
  // A single 100×80 node at world (100,50). Its right-edge midpoint ('e' handle)
  // sits at world (200,90) → screen (200,90) at identity viewport.
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
    }),
    id: 'a',
  });
  const selectedIds = new Set<string>(['a']);
  let lastPresence: unknown = null;

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
  });

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => null,
      setLocalPresence: (p: unknown) => {
        lastPresence = p;
      },
    },
    // The fork's plugin set: NO 'selection' renderer. Only cursorManager / snap
    // would resolve (and they're absent here too).
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext;

  return { ctx, getPresence: () => lastPresence };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function downAt(screenX: number, screenY: number): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type: 'pointerdown',
  } as unknown as PointerEvent;
}

describe('TransformInteraction handle grab from projected selection geometry', () => {
  it('starts a resize gesture when grabbing the right-edge handle', () => {
    const { ctx, getPresence } = setup();
    const interaction = new TransformInteraction(ctx);
    // Grab the 'e' handle at screen (200,90).
    const grabbed = interaction.onPointerDown(
      downAt(200, 90),
      { x: 200, y: 90 },
      RECT,
    );
    expect(grabbed).toBe(true);
    expect(interaction.isActive).toBe(true);
    // Presence seeded with a resize gesture for the selected node.
    const presence = getPresence() as {
      kind: string;
      nodeIds: string[];
    } | null;
    expect(presence?.kind).toBe('resize');
    expect(presence?.nodeIds).toContain('a');
  });

  it('does NOT start a gesture when grabbing the interior (no handle)', () => {
    const { ctx } = setup();
    const interaction = new TransformInteraction(ctx);
    // Dead center of the node (world/screen 150,90) — no handle there.
    const grabbed = interaction.onPointerDown(
      downAt(150, 90),
      { x: 150, y: 90 },
      RECT,
    );
    expect(grabbed).toBe(false);
    expect(interaction.isActive).toBe(false);
  });

  it('starts a rotate gesture in the off-corner rotation arc', () => {
    const { ctx, getPresence } = setup();
    const interaction = new TransformInteraction(ctx);
    const start = rotationControlScreenPoint({
      pos: { x: 100, y: 50 },
      outX: -Math.SQRT1_2,
      outY: -Math.SQRT1_2,
    });
    const grabbed = interaction.onPointerDown(
      downAt(start.x, start.y),
      start,
      RECT,
    );
    expect(grabbed).toBe(true);
    const presence = getPresence() as { kind: string } | null;
    expect(presence?.kind).toBe('rotate');
  });
});
