import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { SceneGeometryProjection } from '../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../src/systems/sceneGeometry/readPlan';
import { applyEditIntentsToGraph } from './_testCanvasStateProvider';
import { canvasStateFixture } from '../_canvasStateFixture';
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
import { createNode } from '@repo/engine/nodes';
import {
  affineBoxCenter,
  mapAffinePoint,
  nodeWorldAffine,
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
import { drawnSceneRead } from '../../src/interactions/helpers/drawnSceneRead';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';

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
  return canvasStateFixture({
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    isEditable: () => true,
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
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
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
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
    commit: (label, fn) => {
      rec.commits.push({ label });
      graph.batchUpdate(() =>
        fn(graph, createTestSceneGraphsByPage(graph, 'page-1')),
      );
      return Promise.resolve();
    },
    commitEditIntents: async (label, intents) => {
      rec.commits.push({ label });
      applyEditIntentsToGraph(graph, intents, 'page-1');
    },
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
    createInstance: vi.fn(() => null),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
      cursorVisible: true,
    }),
    subscribe: () => noop,
  });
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

function setup(
  initialSelection: string[],
  label?: { id: string; point: Point },
): Setup {
  const graph = createStandaloneSceneGraph();
  for (const [id, box] of [
    ['a', A],
    ['b', B],
    ['c', C],
    ['d', D],
  ] as const) {
    graph.addNode({
      ...createNode(label?.id === id ? 'frame' : 'rect', {
        transform: { ...box, rotation: 0 },
      }),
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
    getPlugin: (name: string) =>
      name === 'containerLabels' && label
        ? {
            hitTestLabel: (x: number, y: number) =>
              x === label.point.x && y === label.point.y
                ? { nodeId: label.id, distancePx: 0 }
                : null,
          }
        : undefined,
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
 * Press, move well past the drag threshold, release — a DRAG. The 2-unit
 * lead-in crosses the threshold, so the gesture is driven by a stream of
 * samples rather than one.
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

describe('SelectionHandler — linear segment endpoints', () => {
  function lineSetup() {
    const s = setup(['a']);
    for (const id of ['a', 'b', 'c', 'd']) s.graph.removeNode(id);
    s.graph.addNode({
      ...createNode('line', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      }),
      id: 'a',
    });
    reconcileSpatialIndex(s.graph, s.ctx.spatialIndex, new Set(['__all__']));
    return s;
  }
  function worldPoints(s: Setup) {
    const world = nodeWorldAffine(s.graph, 'a');
    return s.graph
      .getNode('a')!
      .components.points!.points.map(([x, y]) =>
        mapAffinePoint(world, { x, y }),
      );
  }

  it.each([
    { index: 0, scale: 0.1, flipHorizontal: false },
    { index: 1, scale: 0.1, flipHorizontal: false },
    { index: 0, scale: 2, flipHorizontal: true },
    { index: 1, scale: 2, flipHorizontal: true },
  ] as const)(
    'keeps the other end fixed under nested rotation, shear and reflection (end $index, zoom $scale)',
    async ({ index, scale, flipHorizontal }) => {
      const s = lineSetup();
      try {
        s.graph.addNode({
          ...createNode('frame', {
            transform: {
              x: 100,
              y: 80,
              width: 300,
              height: 300,
              rotation: 37,
              skew: 25,
              flipHorizontal,
            },
          }),
          id: 'parent',
        });
        s.graph.moveNode('a', 'parent');
        s.graph.updateComponent('a', 'transform', { flipHorizontal: true });
        vi.spyOn(s.state, 'getViewport').mockReturnValue({
          x: 71,
          y: 43,
          scale,
        });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        const before = worldPoints(s);
        const point = before[index]!;
        // A small grab offset must not make the endpoint jump to the pointer.
        await drag(
          s,
          { x: point.x * scale + 74, y: point.y * scale + 44 },
          { dx: 20, dy: -10 },
        );
        const after = worldPoints(s);
        expect(after[index]!.x).toBeCloseTo(point.x + 20 / scale, 5);
        expect(after[index]!.y).toBeCloseTo(point.y - 10 / scale, 5);
        expect(after[1 - index]!.x).toBeCloseTo(before[1 - index]!.x, 5);
        expect(after[1 - index]!.y).toBeCloseTo(before[1 - index]!.y, 5);
        expect(s.rec.commits).toHaveLength(1);
      } finally {
        s.handler.destroy();
      }
    },
  );

  it.each([false, true])(
    'takes width ownership from Fill and restores it on return (return: %s)',
    async (returnToStart) => {
      const s = lineSetup();
      try {
        s.graph.addNode({
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 100, height: 80 },
            children: {
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                padding: { top: 0, right: 0, bottom: 0, left: 0 },
              },
            },
          }),
          id: 'parent',
        });
        s.graph.moveNode('a', 'parent');
        s.graph.updateComponent('a', 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'fixed' },
        });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        if (returnToStart) {
          s.handler.onPointerDown(
            pointerEvent('pointerdown', { clientX: 100, clientY: 20 }),
            s.canvas,
          );
          s.handler.onPointerMove(
            pointerEvent('pointermove', { clientX: 60, clientY: 20 }),
            s.canvas,
          );
          s.handler.onPointerMove(
            pointerEvent('pointermove', { clientX: 100, clientY: 20 }),
            s.canvas,
          );
          await s.handler.onPointerUp(
            pointerEvent('pointerup', { clientX: 100, clientY: 20 }),
            s.canvas,
          );
        } else {
          await drag(s, { x: 100, y: 20 }, { dx: -40, dy: 0 });
        }
        expect(
          s.graph.getNode('a')!.components.layoutChild!.sizing.horizontal,
        ).toBe(returnToStart ? 'fill' : 'fixed');
        const settled = new SceneGeometryProjection({
          textLayoutMetrics: null,
        }).project(graphGeometryRead(s.graph), { invalidatedIds: ['a'] });
        expect(
          settled.patches.get('a')?.transform?.width ??
            s.graph.getNode('a')!.components.transform.width,
        ).toBe(returnToStart ? 100 : 60);
        expect(s.rec.commits).toHaveLength(returnToStart ? 0 : 1);
      } finally {
        s.handler.destroy();
      }
    },
  );

  it('preserves directed endpoints when the moving end crosses the fixed one', async () => {
    const s = lineSetup();
    try {
      await drag(s, { x: 100, y: 20 }, { dx: -150, dy: 0 });
      const points = worldPoints(s);
      expect(points[0]!.x).toBeCloseTo(0, 6);
      expect(points[1]!.x).toBeCloseTo(-50, 6);
      expect(points[0]!.y).toBeCloseTo(20, 6);
      expect(points[1]!.y).toBeCloseTo(20, 6);
    } finally {
      s.handler.destroy();
    }
  });

  it('uses the existing whole-segment rotation with a stable center and length', async () => {
    const s = lineSetup();
    try {
      await drag(s, { x: 117, y: 20 }, { dx: -67, dy: 67 });
      const points = worldPoints(s);
      expect(points[0]!.x).toBeCloseTo(50, 5);
      expect(points[0]!.y).toBeCloseTo(-30, 5);
      expect(points[1]!.x).toBeCloseTo(50, 5);
      expect(points[1]!.y).toBeCloseTo(70, 5);
      expect(s.rec.commits).toHaveLength(1);
    } finally {
      s.handler.destroy();
    }
  });

  it.each(['pointercancel', 'read-only'] as const)(
    'discards an endpoint preview on %s without a history entry',
    async (reason) => {
      const s = lineSetup();
      try {
        s.handler.onPointerDown(
          pointerEvent('pointerdown', { clientX: 100, clientY: 20 }),
          s.canvas,
        );
        s.handler.onPointerMove(
          pointerEvent('pointermove', { clientX: 120, clientY: 50 }),
          s.canvas,
        );
        expect(worldPoints(s)).toEqual([
          { x: 0, y: 20 },
          { x: 100, y: 20 },
        ]);
        if (reason === 'read-only')
          vi.spyOn(s.state, 'isEditable').mockReturnValue(false);
        await s.handler.onPointerUp(
          pointerEvent(
            reason === 'pointercancel' ? 'pointercancel' : 'pointerup',
            { clientX: 120, clientY: 50 },
          ),
          s.canvas,
        );
        expect(worldPoints(s)).toEqual([
          { x: 0, y: 20 },
          { x: 100, y: 20 },
        ]);
        expect(s.rec.commits).toEqual([]);
        expect(s.ctx.presence.getLocalPresence()).toBeNull();
      } finally {
        s.handler.destroy();
      }
    },
  );

  it('does not create a history entry for a click on an endpoint', async () => {
    const s = lineSetup();
    try {
      await click(s, { x: 100, y: 20 });
      expect(s.rec.commits).toEqual([]);
    } finally {
      s.handler.destroy();
    }
  });

  it.each(['line', 'arrow'] as const)(
    'moves one %s endpoint freely and keeps the other fixed',
    async (type) => {
      const s = setup(['a']);
      try {
        for (const id of ['a', 'b', 'c', 'd']) s.graph.removeNode(id);
        s.graph.addNode({
          ...createNode(type, {
            transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
          }),
          id: 'a',
        });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        await drag(s, { x: 100, y: 20 }, { dx: 20, dy: 30 });
        const node = s.graph.getNode('a')!;
        const world = nodeWorldAffine(s.graph, 'a');
        const points = node.components.points!.points.map(([x, y]) =>
          mapAffinePoint(world, { x, y }),
        );
        expect(points[0]!.x).toBeCloseTo(0, 6);
        expect(points[0]!.y).toBeCloseTo(20, 6);
        expect(points[1]!.x).toBeCloseTo(120, 6);
        expect(points[1]!.y).toBeCloseTo(50, 6);
        expect(node.components.transform.height).toBe(40);
        expect(s.rec.commits).toHaveLength(1);
        if (type === 'arrow')
          expect(node.components.endpoints?.end).toBe('arrow');
      } finally {
        s.handler.destroy();
      }
    },
  );
});

describe('SelectionHandler — thin object grab', () => {
  it.each([
    {
      selected: false,
      height: 60,
      y: 3,
      expected: { x: 0, y: 10, width: 60, height: 60 },
    },
    {
      selected: true,
      height: 60,
      y: 3,
      expected: { x: 0, y: 10, width: 60, height: 50 },
    },
    {
      selected: true,
      height: 24,
      y: 3,
      expected: { x: 0, y: 10, width: 60, height: 24 },
    },
    {
      selected: true,
      height: 24,
      y: 1,
      expected: { x: 0, y: 10, width: 60, height: 14 },
    },
  ])(
    'uses inward resizing only for a selected element outside its move surface (selected: $selected, height: $height, inset: $y)',
    async ({ selected, height, y, expected }) => {
      const s = setup(selected ? ['a'] : []);
      try {
        for (const id of ['b', 'c', 'd']) s.graph.removeNode(id);
        s.graph.updateComponent('a', 'transform', { height });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        await drag(s, { x: 30, y }, { dx: 0, dy: 10 });
        expect([...s.selectedIds]).toEqual(['a']);
        expect(s.graph.getNode('a')!.components.transform).toMatchObject(
          expected,
        );
      } finally {
        s.handler.destroy();
      }
    },
  );

  it.each([
    {
      corner: 'nw',
      from: { x: -1, y: -1 },
      by: { dx: -10, dy: -10 },
      expected: { x: -100, y: -100, width: 160, height: 1100 },
    },
    {
      corner: 'ne',
      from: { x: 7, y: -1 },
      by: { dx: 10, dy: -10 },
      expected: { x: 0, y: -100, width: 160, height: 1100 },
    },
    {
      corner: 'sw',
      from: { x: -1, y: 101 },
      by: { dx: -10, dy: 10 },
      expected: { x: -100, y: 0, width: 160, height: 1100 },
    },
    {
      corner: 'se',
      from: { x: 7, y: 101 },
      by: { dx: 10, dy: 10 },
      expected: { x: 0, y: 0, width: 160, height: 1100 },
    },
  ])(
    'resizes both axes using the $corner corner when its square is hidden',
    async ({ from, by, expected }) => {
      const s = setup(['a']);
      try {
        for (const id of ['b', 'c', 'd']) s.graph.removeNode(id);
        s.graph.updateComponent('a', 'transform', { width: 60, height: 1000 });
        vi.spyOn(s.state, 'getViewport').mockReturnValue({
          x: 0,
          y: 0,
          scale: 0.1,
        });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        await drag(s, from, by);
        expect(s.graph.getNode('a')!.components.transform).toMatchObject(
          expected,
        );
      } finally {
        s.handler.destroy();
      }
    },
  );

  it.each([
    {
      edge: 'w',
      from: { x: -1, y: 15 },
      by: { dx: -10, dy: 20 },
      expected: { x: -100, y: 0, width: 160, height: 1000 },
    },
    {
      edge: 'e',
      from: { x: 7, y: 15 },
      by: { dx: 10, dy: 20 },
      expected: { x: 0, y: 0, width: 160, height: 1000 },
    },
  ])(
    'resizes the $edge side beyond the corner hit zone',
    async ({ from, by, expected }) => {
      const s = setup(['a']);
      try {
        for (const id of ['b', 'c', 'd']) s.graph.removeNode(id);
        s.graph.updateComponent('a', 'transform', { width: 60, height: 1000 });
        vi.spyOn(s.state, 'getViewport').mockReturnValue({
          x: 0,
          y: 0,
          scale: 0.1,
        });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        await drag(s, from, by);
        expect(s.graph.getNode('a')!.components.transform).toMatchObject(
          expected,
        );
      } finally {
        s.handler.destroy();
      }
    },
  );

  it.each([
    {
      edge: 'n',
      width: 120,
      height: 1000,
      from: { x: 6, y: -1 },
      by: { dx: 20, dy: -10 },
      expected: { x: 0, y: -100, width: 120, height: 1100 },
    },
    {
      edge: 's',
      width: 120,
      height: 1000,
      from: { x: 6, y: 101 },
      by: { dx: 20, dy: 10 },
      expected: { x: 0, y: 0, width: 120, height: 1100 },
    },
    {
      edge: 'e',
      width: 1000,
      height: 120,
      from: { x: 101, y: 6 },
      by: { dx: 20, dy: 10 },
      expected: { x: 0, y: 0, width: 1200, height: 120 },
    },
    {
      edge: 'w',
      width: 1000,
      height: 120,
      from: { x: -1, y: 6 },
      by: { dx: -20, dy: 10 },
      expected: { x: -200, y: 0, width: 1200, height: 120 },
    },
  ])(
    'lengthens a thin rectangle using its $edge midpoint without resizing the other axis',
    async ({ width, height, from, by, expected }) => {
      const s = setup(['a']);
      try {
        for (const id of ['b', 'c', 'd']) s.graph.removeNode(id);
        s.graph.updateComponent('a', 'transform', { width, height });
        vi.spyOn(s.state, 'getViewport').mockReturnValue({
          x: 0,
          y: 0,
          scale: 0.1,
        });
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        await drag(s, from, by);
        expect(s.graph.getNode('a')!.components.transform).toMatchObject(
          expected,
        );
      } finally {
        s.handler.destroy();
      }
    },
  );

  it.each([true, false])(
    'moves a thin object without resizing it (selected: %s)',
    async (selected) => {
      const s = setup(selected ? ['a'] : []);
      for (const id of ['b', 'c', 'd']) s.graph.removeNode(id);
      s.graph.updateComponent('a', 'transform', { width: 1000, height: 20 });
      vi.spyOn(s.state, 'getViewport').mockReturnValue({
        x: 0,
        y: 0,
        scale: 0.1,
      });
      reconcileSpatialIndex(s.graph, s.ctx.spatialIndex, new Set(['__all__']));

      await drag(s, { x: 50, y: selected ? 1 : -10 }, { dx: 20, dy: 10 });

      expect([...s.selectedIds]).toEqual(['a']);
      expect(s.graph.getNode('a')!.components.transform).toMatchObject({
        x: 200,
        y: 100,
        width: 1000,
        height: 20,
      });
      s.handler.destroy();
    },
  );

  it('keeps the outside edge available for resizing a thin selection', async () => {
    const s = setup(['a']);
    for (const id of ['b', 'c', 'd']) s.graph.removeNode(id);
    s.graph.updateComponent('a', 'transform', { width: 1000, height: 20 });
    vi.spyOn(s.state, 'getViewport').mockReturnValue({
      x: 0,
      y: 0,
      scale: 0.1,
    });
    reconcileSpatialIndex(s.graph, s.ctx.spatialIndex, new Set(['__all__']));

    await drag(s, { x: 50, y: 12 }, { dx: 0, dy: 10 });

    expect(s.graph.getNode('a')!.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 1000,
      height: 120,
    });
    s.handler.destroy();
  });
});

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

    it('selects a container by its label on release without moving the selection', async () => {
      const point = { x: 170, y: 135 };
      const s = setup(['a', 'b'], { id: 'c', point });

      s.handler.onPointerDown(
        pointerEvent('pointerdown', { clientX: point.x, clientY: point.y }),
        s.canvas,
      );
      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
      await s.handler.onPointerUp(
        pointerEvent('pointerup', { clientX: point.x, clientY: point.y }),
        s.canvas,
      );

      expect(s.selectedIds).toEqual(new Set(['c']));
      expect(s.rec.commits).toEqual([]);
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
      // Travel under the drag threshold moves nothing, so the release gets the
      // same answer a motionless press would.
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

      expect(s.rec.commits).toEqual([]);
      // Empty space inside the box clears.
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
    it.each([
      { direction: 'vertical', scale: 1 },
      { direction: 'vertical', scale: 0.75 },
      { direction: 'horizontal', scale: 1 },
      { direction: 'horizontal', scale: 0.75 },
    ] as const)(
      'grabs both children across settled $direction Auto Layout at zoom $scale',
      async ({ direction, scale }) => {
        const s = setup(['a', 'b']);
        vi.spyOn(s.state, 'getViewport').mockReturnValue({ x: 0, y: 0, scale });
        s.graph.addNode({
          ...createNode('frame', {
            transform: { x: 100, y: 100, width: 300, height: 300 },
            children: {
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                direction,
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                padding: { top: 20, right: 20, bottom: 20, left: 20 },
                distribution: { mode: 'packed', gap: 30 },
              },
            },
          }),
          id: 'layout',
        });
        for (const id of ['a', 'c', 'b']) {
          s.graph.moveNode(id, 'layout');
          s.graph.updateComponent(id, 'transform', { x: 0, y: 0 });
        }
        const settled = new SceneGeometryProjection({
          textLayoutMetrics: null,
        }).project(graphGeometryRead(s.graph), { invalidatedIds: ['layout'] });
        const background = s.ctx.localScene.forOwner(Symbol('settled-layout'), {
          role: 'derived-background',
        });
        for (const [id, patch] of settled.patches) {
          background.replaceOverride(id, patch);
        }
        const visible = drawnSceneRead(s.ctx).graph;
        reconcileSpatialIndex(visible, s.ctx.spatialIndex, new Set(['__all__']));
        const center = mapAffinePoint(nodeWorldAffine(visible, 'c'), {
          x: 20,
          y: 20,
        });
        const start = ['a', 'b'].map((id) =>
          mapAffinePoint(nodeWorldAffine(visible, id), { x: 0, y: 0 }),
        );
        const axis = direction === 'vertical' ? 'y' : 'x';
        expect(center[axis]).toBeGreaterThan(160);

        await drag(
          s,
          { x: center.x * scale, y: center.y * scale },
          { dx: 465 * scale, dy: 317 * scale },
        );

        expect(s.selectedIds).toEqual(new Set(['a', 'b']));
        expect(s.graph.getNode('a')!.parentId).toBeNull();
        expect(s.graph.getNode('b')!.parentId).toBeNull();
        expect(s.graph.getNode('c')!.parentId).toBe('layout');
        for (const [index, id] of ['a', 'b'].entries()) {
          expect(worldXY(s.graph, id)).toEqual({
            x: start[index]!.x + 465,
            y: start[index]!.y + 317,
          });
        }
        expect(s.rec.commits).toEqual([{ label: 'Move' }]);
        s.handler.destroy();
      },
    );

    it.each([
      { id: 'a', point: { x: 30, y: -15 } },
      { id: 'c', point: { x: 170, y: 135 } },
    ])('keeps the whole selection when dragging label $id', async (label) => {
      const s = setup(['a', 'b'], label);

      await drag(s, label.point, { dx: 50, dy: 50 });

      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x + 50, y: A.y + 50 });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x + 50, y: B.y + 50 });
      expect(worldXY(s.graph, 'c')).toEqual({ x: C.x, y: C.y });
      expect(s.selectedIds).toEqual(new Set(['a', 'b']));
    });

    it('drags the whole selection immediately after Shift-adding a member', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
      const s = setup(['b']);
      try {
        await click(s, ON_A, { shiftKey: true });
        expect(s.selectedIds).toEqual(new Set(['a', 'b']));

        await drag(s, ON_A, { dx: 50, dy: 50 });

        expect(worldXY(s.graph, 'a')).toEqual({ x: A.x + 50, y: A.y + 50 });
        expect(worldXY(s.graph, 'b')).toEqual({ x: B.x + 50, y: B.y + 50 });
        expect(s.selectedIds).toEqual(new Set(['a', 'b']));
      } finally {
        clock.mockRestore();
        s.handler.destroy();
      }
    });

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
     * The box is offered to Option (unlike Shift), because Option changes what
     * the drag does rather than what the press selects.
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
      // Exactly 50, as a Move would travel: the copy keeps the press anchor,
      // so the 2-unit lead-in is not lost to re-anchoring.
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

    it('Option-dragging a selected frame name duplicates every selected root', async () => {
      const point = { x: 30, y: -15 };
      const s = setup(['a', 'b'], { id: 'a', point });
      const before = new Set(s.graph.getAllNodes().keys());

      await drag(s, point, { dx: 50, dy: 50 }, { altKey: true });

      const added = [...s.graph.getAllNodes().keys()].filter(
        (id) => !before.has(id),
      );
      expect(added).toHaveLength(2);
      expect(s.selectedIds).toEqual(new Set(added));
      expect(worldXY(s.graph, 'a')).toEqual({ x: A.x, y: A.y });
      expect(worldXY(s.graph, 'b')).toEqual({ x: B.x, y: B.y });
      expect(s.rec.commits).toEqual([{ label: 'Duplicate' }]);
    });

    it('shift-click on a selected element inside the box still toggles it off', async () => {
      const s = setup(['a', 'b']);

      await click(s, ON_A, { shiftKey: true });

      expect(s.state.toggleSelect).toHaveBeenCalledWith(
        nodeSceneTarget('a'),
        'preview',
      );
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
