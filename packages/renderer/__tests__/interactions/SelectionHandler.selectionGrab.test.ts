/**
 * SelectionHandler — the selection box as a DRAG surface.
 *
 * The contract, in one sentence: a pointerdown inside a selection box does NOT
 * change the selection, it only opens the possibility of dragging the whole
 * selection; a pointerup that never moved behaves exactly as if the box were
 * not there — hit-test whatever is under the cursor and select that, or
 * nothing.
 *
 * The whole matrix is pinned here, both directions, because each half passes an
 * implementation that broke the other: a suite that only proves the collapse
 * passes one that lost multi-drag, and one that only proves multi-drag passes
 * one that never collapses.
 *
 * The fixture places the two selected elements FAR APART so the box has a large
 * interior that belongs to no element, and puts a THIRD, UNSELECTED element in
 * that interior — a fixture whose elements touch cannot express the empty-space
 * cases at all.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import {
  affineBoxCenter,
  WorldTransformCache,
  SpatialIndex,
  type Point,
} from '@repo/engine/geometry';
import {
  LocalScene,
  nodeSceneTarget,
  type SceneGraph,
} from '@repo/engine/scene';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';
import {
  emptyComponentIndex,
  nodeIdsFromTargets,
  nodeSelection,
} from '../_sceneSelection';

/**
 * The fixture, in world units at viewport scale 1.
 *
 * ```
 *   (0,0)┌──────────────────────────────── selection box ─┐
 *        │ ┌────┐ a                                       │
 *        │ └────┘        ·(250,100) empty space in box    │
 *        │        ┌──┐ c  (unselected, INSIDE the box)    │
 *        │        └──┘                                    │
 *        │                                    ┌────┐ b    │
 *        └────────────────────────────────────└────┘(360,360)
 *                                                     ┌────┐ d
 *                                                     └────┘ (outside the box)
 * ```
 */
const A = { x: 0, y: 0, width: 60, height: 60 };
const B = { x: 300, y: 300, width: 60, height: 60 };
const C = { x: 150, y: 150, width: 40, height: 40 };
const D = { x: 500, y: 500, width: 40, height: 40 };

/** Points the matrix presses on. Every one is >GRAB_HIT_PADDING from any other element. */
const ON_A = { x: 30, y: 30 };
const ON_C = { x: 170, y: 170 };
const EMPTY_INSIDE_BOX = { x: 250, y: 100 };
const ON_D_OUTSIDE_BOX = { x: 520, y: 520 };
const EMPTY_OUTSIDE_BOX = { x: 450, y: 450 };

interface Recording {
  commits: { label: string }[];
}

function makeProvider(
  graph: SceneGraph,
  selectedIds: Set<string>,
  rec: Recording,
): CanvasStateProvider {
  const noop = () => {};
  return {
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getComponentIndex: () => emptyComponentIndex,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0,
      background: 0,
      primaryColor: 0x0066ff,
      selectionColor: 0x0066ff,
      backgroundPattern: 'dots',
      canvasColor: '#fff',
    }),
    getEditingPathId: () => null,
    getCreationProperties: ((type) =>
      type === 'text'
        ? DEFAULT_TEXT_CREATION_PROPERTIES
        : null) as CanvasStateProvider['getCreationProperties'],
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    addNode: (n, p) => graph.addNode(n, p),
    removeNode: (id) => graph.removeNode(id),
    moveNode: (id, p, i) => graph.moveNode(id, p, i),
    reorderChildren: (p, o) => graph.reorderChildren(p, o),
    updateNode: (id, partial) => graph.updateNode(id, partial),
    updateComponent: (id, k, partial) => graph.updateComponent(id, k, partial),
    updateCollectionItem: (id, c, i, partial) =>
      graph.updateCollectionItem(id, c, i, partial),
    insertCollectionItem: (id, c, item, i) =>
      graph.insertCollectionItem(id, c, item, i),
    removeCollectionItem: (id, c, i) => graph.removeCollectionItem(id, c, i),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: (label, fn) => {
      rec.commits.push({ label });
      graph.batchUpdate(() =>
        fn(graph, createTestSceneGraphsByPage(graph, 'page-1')),
      );
      return Promise.resolve();
    },
    commitWithHistoryReceipt: async () => ({ amend: () => {} }),
    commitEditIntents: async () => undefined,
    commitEphemeral: (fn) => fn(),
    select: vi.fn((targets) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
    }),
    deselect: vi.fn((target) => {
      if (target.kind === 'node') selectedIds.delete(target.nodeId);
    }),
    toggleSelect: vi.fn((target) => {
      if (target.kind !== 'node') return;
      if (selectedIds.has(target.nodeId)) selectedIds.delete(target.nodeId);
      else selectedIds.add(target.nodeId);
    }),
    clearSelection: vi.fn(() => {
      selectedIds.clear();
    }),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(),
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    setEditingPathId: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn(() => null),
    removeComponent: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
      cursorVisible: true,
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    subscribe: () => noop,
  };
}

interface Setup {
  graph: SceneGraph;
  handler: SelectionHandler;
  state: CanvasStateProvider;
  selectedIds: Set<string>;
  canvas: HTMLCanvasElement;
  rec: Recording;
  ctx: SharedEngineContext;
}

function setup(initialSelection: string[]): Setup {
  const graph = createStandaloneSceneGraph();
  for (const [id, box] of [
    ['a', A],
    ['b', B],
    ['c', C],
    ['d', D],
  ] as const) {
    graph.addNode({
      ...createNode('rect', { transform: { ...box, rotation: 0 } }),
      id,
    });
  }

  const selectedIds = new Set<string>(initialSelection);
  const rec: Recording = { commits: [] };
  const state = makeProvider(graph, selectedIds, rec);

  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  let localPresence: GesturePresence | null = null;
  const presence = {
    getLocalPresence: () => localPresence,
    setLocalPresence: (next: GesturePresence | null) => {
      localPresence = next;
    },
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };

  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  const ctx = {
    app: {} as unknown,
    canvas,
    layers: {
      background: {},
      content: {},
      ui: { addChild: vi.fn() },
    } as unknown,
    state,
    presence,
    keyboard: {
      onKeydown: vi.fn(() => () => {}),
      onKeyup: vi.fn(() => () => {}),
    } as unknown,
    dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
    getPlugin: () => undefined,
    requestRender: vi.fn(),
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
  } as unknown as SharedEngineContext;

  const handler = new SelectionHandler();
  handler.init(ctx);

  return { graph, handler, state, selectedIds, canvas, rec, ctx };
}

function pointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  opts: {
    clientX: number;
    clientY: number;
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
  },
): PointerEvent {
  return new PointerEvent(type, {
    clientX: opts.clientX,
    clientY: opts.clientY,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    metaKey: opts.metaKey ?? false,
    button: 0,
    pointerId: 1,
    bubbles: true,
  });
}

/** Press and release at one point without moving — a CLICK. */
async function click(
  s: Setup,
  point: { x: number; y: number },
  opts: { shiftKey?: boolean; altKey?: boolean } = {},
): Promise<void> {
  s.handler.onPointerDown(
    pointerEvent('pointerdown', {
      clientX: point.x,
      clientY: point.y,
      ...opts,
    }),
    s.canvas,
  );
  await s.handler.onPointerUp(
    pointerEvent('pointerup', { clientX: point.x, clientY: point.y, ...opts }),
    s.canvas,
  );
}

/**
 * Press, move well past the drag threshold, release — a DRAG.
 *
 * TWO moves, not one. A pointer emits a stream, and a gesture that reads only
 * its last event is a gesture nobody has tested against one. The short lead-in
 * is deliberately the move that crosses the drag threshold, so a duplicate drag
 * has its copy prepared on one sample and carried by the next — which is
 * exactly the sequence that used to leave the copy trailing the pointer by the
 * lead-in, and no longer does.
 */
async function drag(
  s: Setup,
  from: { x: number; y: number },
  by: { dx: number; dy: number },
  opts: { shiftKey?: boolean; altKey?: boolean } = {},
): Promise<void> {
  const to = { x: from.x + by.dx, y: from.y + by.dy };
  const via = {
    x: from.x + Math.sign(by.dx) * 2,
    y: from.y + Math.sign(by.dy) * 2,
  };
  s.handler.onPointerDown(
    pointerEvent('pointerdown', { clientX: from.x, clientY: from.y, ...opts }),
    s.canvas,
  );
  s.handler.onPointerMove(
    pointerEvent('pointermove', { clientX: via.x, clientY: via.y, ...opts }),
    s.canvas,
  );
  s.handler.onPointerMove(
    pointerEvent('pointermove', { clientX: to.x, clientY: to.y, ...opts }),
    s.canvas,
  );
  await s.handler.onPointerUp(
    pointerEvent('pointerup', { clientX: to.x, clientY: to.y, ...opts }),
    s.canvas,
  );
}

function worldXY(graph: SceneGraph, id: string): { x: number; y: number } {
  const t = graph.getNode(id)!.components.transform;
  return { x: t.x, y: t.y };
}

function cursorAfter(grab: Point, pivot: Point, deltaDeg: number): Point {
  const radius = Math.hypot(grab.x - pivot.x, grab.y - pivot.y);
  const angle =
    Math.atan2(grab.y - pivot.y, grab.x - pivot.x) + (deltaDeg * Math.PI) / 180;
  return {
    x: pivot.x + Math.cos(angle) * radius,
    y: pivot.y + Math.sin(angle) * radius,
  };
}

describe('SelectionHandler — rotation continuation ownership', () => {
  it('reuses one pivot across consecutive rotations handled by the same selection handler', async () => {
    const s = setup(['a', 'b']);
    s.graph.updateComponent('a', 'transform', {
      x: 17,
      y: 29,
      width: 181,
      height: 53,
      rotation: 11,
    });
    s.graph.updateComponent('b', 'transform', {
      x: 307,
      y: 173,
      width: 67,
      height: 211,
      rotation: -19,
    });
    const before = ['a', 'b'].map((id) => ({
      id,
      transform: structuredClone(s.graph.getNode(id)!.components.transform),
    }));
    const startGeometry = buildSelectionHitGeometry({
      selectedIds: s.selectedIds,
      graph: s.graph,
      presence: s.ctx.presence,
      worldTransformCache: s.ctx.worldTransformCache,
      viewport: { x: 0, y: 0, scale: 1 },
      editingNodeId: null,
      hoveredId: null,
    });
    const pivot = affineBoxCenter(startGeometry.scopes[0]!.box);

    await rotateSelection(s, pivot, 37);
    await rotateSelection(s, pivot, -37);

    for (const member of before) {
      const actual = s.graph.getNode(member.id)!.components.transform;
      expect(Math.abs(actual.x - member.transform.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(actual.y - member.transform.y)).toBeLessThanOrEqual(1);
      expect(actual.rotation).toBeCloseTo(member.transform.rotation, 9);
    }
  });
});

async function rotateSelection(
  s: Setup,
  pivot: Point,
  deltaDeg: number,
): Promise<void> {
  const geometry = buildSelectionHitGeometry({
    selectedIds: s.selectedIds,
    graph: s.graph,
    presence: s.ctx.presence,
    worldTransformCache: s.ctx.worldTransformCache,
    viewport: { x: 0, y: 0, scale: 1 },
    editingNodeId: null,
    hoveredId: null,
  });
  const corner = geometry.corners.find(({ scopeIndex }) => scopeIndex === 0)!;
  const grab = rotationControlScreenPoint(corner);
  const target = cursorAfter(grab, pivot, deltaDeg);
  s.handler.onPointerDown(
    pointerEvent('pointerdown', { clientX: grab.x, clientY: grab.y }),
    s.canvas,
  );
  s.handler.onPointerMove(
    pointerEvent('pointermove', { clientX: target.x, clientY: target.y }),
    s.canvas,
  );
  await s.handler.onPointerUp(
    pointerEvent('pointerup', { clientX: target.x, clientY: target.y }),
    s.canvas,
  );
}

describe('SelectionHandler — the selection box is a drag surface, not a selection surface', () => {
  describe('a pointerup WITHOUT movement selects what is under the cursor', () => {
    it('click a SELECTED element → the selection collapses to that element', async () => {
      const s = setup(['a', 'b']);

      await click(s, ON_A);

      expect(s.selectedIds).toEqual(new Set(['a']));
    });

    it('click EMPTY SPACE inside the box → the selection is cleared', async () => {
      const s = setup(['a', 'b']);

      await click(s, EMPTY_INSIDE_BOX);

      expect(s.selectedIds).toEqual(new Set());
    });

    it('click an UNSELECTED element inside the box → that element becomes the selection', async () => {
      const s = setup(['a', 'b']);

      await click(s, ON_C);

      expect(s.selectedIds).toEqual(new Set(['c']));
    });

    it('a click inside the box commits nothing to the document', async () => {
      const s = setup(['a', 'b']);
      const before = [worldXY(s.graph, 'a'), worldXY(s.graph, 'b')];

      await click(s, EMPTY_INSIDE_BOX);

      expect(s.rec.commits).toEqual([]);
      expect([worldXY(s.graph, 'a'), worldXY(s.graph, 'b')]).toEqual(before);
    });

    it('the press itself changes nothing — only the release decides', async () => {
      const s = setup(['a', 'b']);

      s.handler.onPointerDown(
        pointerEvent('pointerdown', {
          clientX: EMPTY_INSIDE_BOX.x,
          clientY: EMPTY_INSIDE_BOX.y,
        }),
        s.canvas,
      );

      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
      expect(s.state.clearSelection).not.toHaveBeenCalled();
      expect(s.state.select).not.toHaveBeenCalled();
    });

    it('a nudge too short to be a drag still selects what is under the cursor', async () => {
      // THE THRESHOLD DECIDES WHETHER THIS WAS A DRAG. IT DOES NOT HOLD THE
      // ELEMENT STILL. A pointer that travels less than `MIN_DRAG_THRESHOLD`
      // moves the selection and commits a Move — and is still a click, so the
      // box owes the release the same answer a motionless press would get.
      //
      // The threshold is a WORLD unit, so this band is a fraction of a screen
      // pixel at 100% zoom and three whole ones at 400% — a hand tremor on a
      // trackpad. Reading "the gesture committed" as "the gesture was a drag"
      // silently costs the user the click they made.
      const s = setup(['a', 'b']);
      const nudged = { x: EMPTY_INSIDE_BOX.x + 0.5, y: EMPTY_INSIDE_BOX.y };

      s.handler.onPointerDown(
        pointerEvent('pointerdown', {
          clientX: EMPTY_INSIDE_BOX.x,
          clientY: EMPTY_INSIDE_BOX.y,
        }),
        s.canvas,
      );
      s.handler.onPointerMove(
        pointerEvent('pointermove', { clientX: nudged.x, clientY: nudged.y }),
        s.canvas,
      );
      await s.handler.onPointerUp(
        pointerEvent('pointerup', { clientX: nudged.x, clientY: nudged.y }),
        s.canvas,
      );

      // The Move landed — this release is on the committed path, not the
      // no-op one, which is the case the flag-based gate got wrong.
      expect(s.rec.commits).toEqual([{ label: 'Move' }]);
      // …and the deferred box click settled anyway: the press was over empty
      // space inside the box, so it clears, exactly as a motionless one does.
      expect(s.selectedIds).toEqual(new Set());
    });

    it('pointercancel inside the box leaves the selection alone', async () => {
      const s = setup(['a', 'b']);

      s.handler.onPointerDown(
        pointerEvent('pointerdown', {
          clientX: EMPTY_INSIDE_BOX.x,
          clientY: EMPTY_INSIDE_BOX.y,
        }),
        s.canvas,
      );
      await s.handler.onPointerUp(
        pointerEvent('pointercancel', {
          clientX: EMPTY_INSIDE_BOX.x,
          clientY: EMPTY_INSIDE_BOX.y,
        }),
        s.canvas,
      );

      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
    });
  });

  describe('a drag from inside the box moves the WHOLE selection', () => {
    it('from empty space inside the box', async () => {
      const s = setup(['a', 'b']);

      await drag(s, EMPTY_INSIDE_BOX, { dx: 50, dy: 50 });

      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x + 50, y: A.y + 50 });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x + 50, y: B.y + 50 });
      expect(worldXY(s.graph, 'c')).toEqual({ x: C.x, y: C.y });
      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
    });

    it('from one of the selected elements', async () => {
      const s = setup(['a', 'b']);

      await drag(s, ON_A, { dx: 50, dy: 50 });

      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x + 50, y: A.y + 50 });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x + 50, y: B.y + 50 });
      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
    });

    /**
     * THE DECISION. A drag that starts on an UNSELECTED element lying inside the
     * box moves the SELECTION, not that element: the box's response is the same
     * everywhere inside it, so what a press does is predictable from what the
     * user can see. Selecting the element first (one click — the row above)
     * remains the way to drag it.
     */
    it('from an UNSELECTED element inside the box — the selection moves, that element does not', async () => {
      const s = setup(['a', 'b']);

      await drag(s, ON_C, { dx: 50, dy: 50 });

      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x + 50, y: A.y + 50 });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x + 50, y: B.y + 50 });
      expect(worldXY(s.graph, 'c')).toEqual({ x: C.x, y: C.y });
      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
    });

    it('a drag lands as exactly one labeled commit', async () => {
      const s = setup(['a', 'b']);

      await drag(s, EMPTY_INSIDE_BOX, { dx: 50, dy: 50 });

      expect(s.rec.commits).toEqual([{ label: 'Move' }]);
    });
  });

  describe('a pointerdown OUTSIDE the box is unchanged', () => {
    it('on an unselected element → it becomes the selection, and drags', async () => {
      const s = setup(['a', 'b']);

      await drag(s, ON_D_OUTSIDE_BOX, { dx: 50, dy: 50 });

      expect(s.selectedIds).toEqual(new Set(['d']));
      expect(worldXY(s.graph, 'd')).toEqual({ x: D.x + 50, y: D.y + 50 });
      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x, y: A.y });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x, y: B.y });
    });

    it('on empty canvas → the selection is cleared', async () => {
      const s = setup(['a', 'b']);

      await click(s, EMPTY_OUTSIDE_BOX);

      expect(s.selectedIds).toEqual(new Set());
    });
  });

  describe('the modifier paths keep their own semantics', () => {
    /**
     * THE BUG THIS TASK EXISTS FOR. Option-dragging an ordinary selected
     * element left nothing behind, because the press never reached a gesture at
     * all: the handler's Alt branch claimed it as a deep-select and returned.
     *
     * The box is not offered to Shift — that is a selection operation — but it
     * IS offered to Option, because Option changes what the drag DOES rather
     * than what the press selects.
     */
    it('Option-dragging from inside the box duplicates the selection', async () => {
      const s = setup(['a']);
      const before = new Set(s.graph.getAllNodes().keys());

      await drag(s, ON_A, { dx: 50, dy: 50 }, { altKey: true });

      const added = [...s.graph.getAllNodes().keys()].filter(
        (id) => !before.has(id),
      );
      expect(added).toHaveLength(1);
      // The source stays exactly where it was; the copy is what travelled.
      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x, y: A.y });
      // 50, EXACTLY — the same distance a Move of the same gesture would have
      // travelled. It used to be 48: the copy was created by the move that
      // CROSSED the drag threshold and `swapDragTarget` re-anchored the gesture
      // there, so the 2-unit lead-in this suite's `drag` emits was spent
      // creating the copy rather than carrying it, and the copy trailed the
      // pointer by that lead-in forever after. Option is now a MODE over one
      // unmoving anchor: nothing re-anchors, so nothing lags. Pinned exactly
      // rather than as "it moved", because a re-anchor anywhere would still
      // pass a looser assertion.
      expect(worldXY(s.graph, added[0]!)).toEqual({
        x: A.x + 50,
        y: A.y + 50,
      });
      // And it lands as a Duplicate in history, not as a Move.
      expect(s.rec.commits).toEqual([{ label: 'Duplicate' }]);
      expect(s.selectedIds).toEqual(new Set(added));
    });

    it('Option-clicking without travelling leaves no copy and selects normally', async () => {
      const s = setup(['a', 'b']);
      const before = new Set(s.graph.getAllNodes().keys());

      await click(s, ON_A, { altKey: true });

      expect([...s.graph.getAllNodes().keys()]).toEqual([...before]);
      expect(s.selectedIds).toEqual(new Set(['a']));
    });

    it('shift-click on a selected element inside the box still toggles it off', async () => {
      const s = setup(['a', 'b']);

      await click(s, ON_A, { shiftKey: true });

      expect(s.state.toggleSelect).toHaveBeenCalledWith(nodeSceneTarget('a'));
      expect(s.selectedIds).toEqual(new Set(['b']));
    });

    it('shift-drag from empty space inside the box still marquee-extends', async () => {
      const s = setup(['a', 'b']);

      // From empty space inside the box down-right across `b` — a marquee, not
      // a move: `b` must not have travelled and `d` must not have joined.
      await drag(s, EMPTY_INSIDE_BOX, { dx: 200, dy: 260 }, { shiftKey: true });

      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x, y: A.y });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x, y: B.y });
      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
    });
  });
});
