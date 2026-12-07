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
import { it, expect, vi } from 'vitest';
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

it('moves freely, changes dominant axes, and recomputes when Shift changes without a pointer move', () => {
  const { drag, getPresence, fireKeydown, fireKeyup } = setup();
  press(drag, 'r1', 50, 50);
  const position = () => getPresence()!.overrides.get('r1')!.transform;

  drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, RECT);
  expect(position()).toMatchObject({ x: 50, y: 40 });

  fireKeydown({ ...EMPTY_MODIFIERS, key: 'Shift', shiftKey: true });
  expect(position()).toMatchObject({ x: 50, y: 10 });

  fireKeyup({ ...EMPTY_MODIFIERS, key: 'Shift' });
  expect(position()).toMatchObject({ x: 50, y: 40 });

  drag.onPointerMove(pmove(90, 80, { shiftKey: true }), { x: 90, y: 80 }, RECT);
  expect(position()).toMatchObject({ x: 50, y: 10 });

  drag.onPointerMove(pmove(80, 90, { shiftKey: true }), { x: 80, y: 90 }, RECT);
  expect(position()).toMatchObject({ x: 10, y: 50 });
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

it('uses the dominant axis and lock state from each session sample', () => {
  const { ctx, getPresence } = setup();
  const session = startCanvasNodeDrag(ctx, {
    primaryId: 'r1',
    rootIds: ['r1'],
    anchorWorld: { x: 50, y: 50 },
  });
  const position = () => getPresence()!.overrides.get('r1')!.transform;

  session.sample(sample(90, 80, true));
  expect(position()).toMatchObject({ x: 50, y: 10 });
  session.sample(sample(80, 90, true));
  expect(position()).toMatchObject({ x: 10, y: 50 });

  session.sample(sample(90, 80));
  expect(position()).toMatchObject({ x: 50, y: 40 });
  session.sample(sample(90, 80, true));
  expect(position()).toMatchObject({ x: 50, y: 10 });
  session.sample(sample(90, 80));
  expect(position()).toMatchObject({ x: 50, y: 40 });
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
