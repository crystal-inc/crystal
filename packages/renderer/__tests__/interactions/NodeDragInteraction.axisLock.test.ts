/**
 * NodeDragInteraction — Shift axis-lock on move.
 *
 * - Drag + Shift constrains motion to a SINGLE axis (whichever of the two
 *   committed deltas dominates): a mostly-horizontal drag locks y to the start,
 *   a mostly-vertical drag locks x.
 * - The lock must apply LIVE — taking effect the instant Shift
 *   is pressed or released MID-gesture, even WITHOUT moving the pointer. The
 *   gesture recomputes from the last pointer position and re-writes presence.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { EMPTY_MODIFIERS, normalizeCanvasModifiers } from '@repo/shared';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { NodeDragInteraction } from '../../src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction';
import {
  startCanvasNodeDrag,
  type DragSample,
} from '../../src/interactions/gestures/NodeDragInteraction/CanvasNodeDragSession';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import {
  emptyComponentIndex,
  nodeIdsFromTargets,
  nodeSelection,
} from '../_sceneSelection';

function makeProvider(
  graph: SceneGraph,
  selectedIds: Set<string>,
): CanvasStateProvider {
  const noop = () => {};
  return {
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    isEditable: () => true,
    getGraph: () => graph,
    getComponentIndex: () => emptyComponentIndex,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getActivePageId: () => 'page-1',
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    moveNode: (id: string, p: string | null, i?: number) =>
      graph.moveNode(id, p, i),
    reorderChildren: (p: string, o: string[]) => graph.reorderChildren(p, o),
    updateComponent: (id: string, k: never, partial: never) =>
      graph.updateComponent(id, k, partial),
    commit: (_label: string, fn: () => void) => {
      fn();
      return Promise.resolve();
    },
    select: vi.fn((targets) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
    }),
    toggleSelect: vi.fn(),
    setDropTargetFrame: vi.fn(),
    tryReleaseLock: vi.fn(),
    tryReleaseLocks: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    subscribe: () => noop,
  } as unknown as CanvasStateProvider;
}

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
    }),
    id: 'r1',
  });

  const selectedIds = new Set<string>(['r1']);
  const state = makeProvider(graph, selectedIds);
  const localScene = new LocalScene(graph);
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  let current: GesturePresence | null = null;
  const keydownCbs = new Set<(e: KeyboardEvent) => void>();
  const keyupCbs = new Set<(e: KeyboardEvent) => void>();

  const ctx = {
    state,
    presence: {
      getLocalPresence: () => current,
      setLocalPresence: (next: GesturePresence | null) => {
        current = next;
      },
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
      setLocalKey: () => {},
      setSharedKey: () => {},
      getKeyedPresences: () => new Map(),
      subscribeKeyed: () => () => {},
    },
    keyboard: {
      onKeydown: (cb: (e: KeyboardEvent) => void) => {
        keydownCbs.add(cb);
        return () => keydownCbs.delete(cb);
      },
      onKeyup: (cb: (e: KeyboardEvent) => void) => {
        keyupCbs.add(cb);
        return () => keyupCbs.delete(cb);
      },
    },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
    requestRender: vi.fn(),
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    localScene,
    lodFlags: {},
  } as unknown as SharedEngineContext;

  const drag = new NodeDragInteraction(ctx);
  const fireKeydown = (e: Partial<KeyboardEvent>) => {
    for (const cb of keydownCbs) cb(e as KeyboardEvent);
  };
  const fireKeyup = (e: Partial<KeyboardEvent>) => {
    for (const cb of keyupCbs) cb(e as KeyboardEvent);
  };

  return {
    drag,
    ctx,
    graph,
    getPresence: () => current,
    fireKeydown,
    fireKeyup,
  };
}

const RECT = {
  left: 0,
  top: 0,
  right: 800,
  bottom: 600,
  width: 800,
  height: 600,
  x: 0,
  y: 0,
  toJSON: () => ({}),
} as DOMRect;

/** Arm the gesture with an origin `SelectionHandler` would have resolved. */
function press(
  drag: NodeDragInteraction,
  primaryId: string,
  x: number,
  y: number,
): boolean {
  return drag.beginDragFor({
    primaryId,
    rootIds: [primaryId],
    anchorWorld: { x, y },
  });
}
function pmove(
  x: number,
  y: number,
  opts: { shiftKey?: boolean } = {},
): PointerEvent {
  return new PointerEvent('pointermove', {
    clientX: x,
    clientY: y,
    pointerId: 1,
    shiftKey: opts.shiftKey,
  });
}

describe('NodeDragInteraction — Shift axis-lock', () => {
  it('locks to the horizontal axis when the horizontal delta dominates', () => {
    const { drag, getPresence } = setup();
    press(drag, 'r1', 50, 50);
    // Drag +40 x, +30 y WITH shift → horizontal dominates → y locked to start.
    drag.onPointerMove(
      pmove(90, 80, { shiftKey: true }),
      { x: 90, y: 80 },
      RECT,
    );
    // r1 start (10,10) + (40,0) = (50,10) local.
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 10,
    });
  });

  it('locks to the vertical axis when the vertical delta dominates', () => {
    const { drag, getPresence } = setup();
    press(drag, 'r1', 50, 50);
    // Drag +30 x, +40 y WITH shift → vertical dominates → x locked to start.
    drag.onPointerMove(
      pmove(80, 90, { shiftKey: true }),
      { x: 80, y: 90 },
      RECT,
    );
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 10,
      y: 50,
    });
  });

  it('does NOT lock without shift (free move)', () => {
    const { drag, getPresence } = setup();
    press(drag, 'r1', 50, 50);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, RECT);
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 40,
    });
  });
});

describe('NodeDragInteraction — live mid-gesture Shift recompute (snap without moving)', () => {
  it('Shift keydown mid-drag locks the axis WITHOUT a pointer move', () => {
    const { drag, getPresence, fireKeydown } = setup();
    press(drag, 'r1', 50, 50);
    // Free drag to (90,80): override (50,40).
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, RECT);
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 40,
    });

    // Press Shift WITHOUT moving the pointer → horizontal dominates → y locks.
    fireKeydown({
      key: 'Shift',
      shiftKey: true,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 10,
    });
  });

  it('Shift keyup mid-drag releases the axis lock WITHOUT a pointer move', () => {
    const { drag, getPresence, fireKeyup } = setup();
    press(drag, 'r1', 50, 50);
    // Drag WITH shift held → locked override (50,10).
    drag.onPointerMove(
      pmove(90, 80, { shiftKey: true }),
      { x: 90, y: 80 },
      RECT,
    );
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 10,
    });

    // Release Shift without moving → free again (50,40).
    fireKeyup({
      key: 'Shift',
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 40,
    });
  });
});

/**
 * A modifier change mid-gesture is just another sample at the current pointer
 * position, so the lock can engage without the pointer moving.
 */
const LOCK_KEYS = { ...EMPTY_MODIFIERS, shiftKey: true };
const sample = (x: number, y: number, locked = false): DragSample => ({
  pointerWorld: { x, y },
  modifiers: normalizeCanvasModifiers(locked ? LOCK_KEYS : EMPTY_MODIFIERS),
});

describe('CanvasNodeDragSession — axis lock is a property of the sample', () => {
  it.each([
    { name: 'horizontal', to: { x: 90, y: 80 }, expected: { x: 50, y: 10 } },
    { name: 'vertical', to: { x: 80, y: 90 }, expected: { x: 10, y: 50 } },
  ])('locks the dominant $name axis', ({ to, expected }) => {
    const { ctx, getPresence } = setup();
    const session = startCanvasNodeDrag(ctx, {
      primaryId: 'r1',
      rootIds: ['r1'],
      anchorWorld: { x: 50, y: 50 },
    });

    session.sample(sample(to.x, to.y, true));

    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject(
      expected,
    );
  });

  it('engages and releases the lock from a sample that did not move', () => {
    const { ctx, getPresence } = setup();
    const session = startCanvasNodeDrag(ctx, {
      primaryId: 'r1',
      rootIds: ['r1'],
      anchorWorld: { x: 50, y: 50 },
    });

    session.sample(sample(90, 80));
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 40,
    });

    session.sample(sample(90, 80, true));
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 10,
    });

    session.sample(sample(90, 80));
    expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 40,
    });
  });
});

it('does not snap the locked axis toward a nearby sibling', () => {
  const { drag, graph, getPresence } = setup();
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 300, y: 13, width: 100, height: 100, rotation: 0 },
    }),
    id: 'nearby',
  });
  press(drag, 'r1', 50, 50);
  drag.onPointerMove(pmove(90, 80, { shiftKey: true }), { x: 90, y: 80 }, RECT);
  expect(getPresence()!.overrides.get('r1')!.transform).toMatchObject({
    x: 50,
    y: 10,
  });
});
