/**
 * A resize within the snap threshold snaps and shows a guide. Physical Control
 * disables snapping for that frame, as in a move; Cmd and Shift do not.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';

function setup() {
  const graph = createStandaloneSceneGraph();
  // A sibling target whose left edge sits at x=203. The moving node's right
  // edge (resized to 200, then dragged +3) lands within the 6px threshold.
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    }),
    id: 's1',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
    }),
    id: 'moving',
  });
  // Place the snap target to the right of the moving node's right edge.
  graph.updateComponent('s1', 'transform', { x: 203, y: 0 });

  const selectedIds = new Set<string>(['moving']);
  const setGuides = vi.fn();
  const clearGuides = vi.fn();
  let lastPresence: unknown = null;

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
  });

  // The handle hit-test is now render-agnostic: TransformInteraction builds the
  // selection geometry from the engine context, so grabbing at the moving node's
  // right-edge midpoint (world 200,90 → screen 200,90 at identity viewport) lands
  // the 'e' handle without any selection-renderer plugin.
  const cursorManager = { setTemporary: vi.fn(), resetTemporary: vi.fn() };
  const snapGuideStore = { setGuides, clearGuides };

  const keyboard = { onKeydown: () => () => {}, onKeyup: () => () => {} };

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard,
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => null,
      setLocalPresence: (p: unknown) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) => {
      if (name === 'cursorManager') return cursorManager;
      if (name === 'snap') return snapGuideStore;
      return undefined;
    },
  } as unknown as SharedEngineContext;

  return {
    graph,
    ctx,
    setGuides,
    clearGuides,
    getPresence: () => lastPresence,
  };
}

const RECT = { left: 0, top: 0 } as DOMRect;

/** A pointer event with the given modifier flags, at a world cursor. */
function ptr(
  opts: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {},
): PointerEvent {
  return {
    clientX: 200,
    clientY: 90,
    shiftKey: opts.shiftKey ?? false,
    altKey: false,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    type: 'pointermove',
  } as unknown as PointerEvent;
}

describe('TransformInteraction resize snap-bypass', () => {
  function dragRightEdge(
    graph: SceneGraph,
    ctx: SharedEngineContext,
    move: PointerEvent,
  ) {
    const interaction = new TransformInteraction(ctx);
    // Grab the right-edge handle at the moving node's right edge (world 200,90).
    const down = { ...ptr(), type: 'pointerdown' } as unknown as PointerEvent;
    interaction.onPointerDown(down, { x: 200, y: 90 }, RECT);
    // Drag the right edge +3 → world x 203, landing within 6px of the
    // sibling's left edge at 203 (snaps exactly).
    interaction.onPointerMove(move, { x: 203, y: 90 }, RECT);
    return interaction;
  }

  it('snaps and shows a guide without the mod modifier', () => {
    const { graph, ctx, setGuides, clearGuides } = setup();
    dragRightEdge(graph, ctx, ptr());

    // The guide for the sibling's left edge (x=203) was fed to the renderer.
    expect(setGuides).toHaveBeenCalled();
    const lastSet = setGuides.mock.calls.at(-1)![0] as Array<{
      axis: string;
      value: number;
    }>;
    expect(lastSet).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 203, sourceId: 's1' }),
    );
    expect(clearGuides).not.toHaveBeenCalled();
  });

  it('bypasses snap and clears guides when Ctrl is held', () => {
    const { graph, ctx, setGuides, clearGuides } = setup();
    dragRightEdge(graph, ctx, ptr({ ctrlKey: true }));

    // Snap compute skipped → no guides set, guides cleared instead.
    expect(setGuides).not.toHaveBeenCalled();
    expect(clearGuides).toHaveBeenCalled();
  });

  it.each([
    ['Cmd', { metaKey: true }],
    ['Shift', { shiftKey: true }],
  ] as const)('keeps snapping when %s is held', (_label, mods) => {
    const { graph, ctx, setGuides } = setup();
    dragRightEdge(graph, ctx, ptr(mods));

    const lastSet = setGuides.mock.calls.at(-1)![0] as Array<{
      axis: string;
      value: number;
    }>;
    expect(lastSet).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 203, sourceId: 's1' }),
    );
  });
});
