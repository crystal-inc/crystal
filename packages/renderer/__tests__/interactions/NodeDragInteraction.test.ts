/**
 * NodeDragInteraction — OVERLAY model (read-only-core compatible).
 *
 * The drag drives presence (translation) + LocalScene (structure) during the
 * gesture and commits ONCE on pointerup. The graph is NEVER mutated mid-drag;
 * Alt-drag copies remain LocalScene ghosts until that terminal commit. These
 * tests pin every migrated behaviour:
 *
 *   - translation → presence override per move (single + multi-select)
 *   - reparent on dwell → owned local projection (no graph write)
 *   - reorder in auto-layout → owned local projection
 *   - alt-duplicate → transient copies dragged via overlay, then materialized
 *   - pointerup → exactly one labeled `commit`, applying transform + reparent
 *   - pointercancel → no commit, overlays cleared, graph untouched
 *   - snap → feeds the presence override (not a graph write)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import {
  WorldTransformCache,
  SpatialIndex,
  mapAffinePoint,
  transformAffine,
} from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { NodeDragInteraction } from '../../src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction';
import { readAutoLayoutInsertion } from '../../src/render-core/chrome/AutoLayoutInsertionPreview';
import { collectAutoLayoutCanvasChrome } from '../../src/render-core/chrome/collectAutoLayoutCanvasChrome';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import {
  emptyComponentIndex,
  nodeIdsFromTargets,
  nodeSelection,
} from '../_sceneSelection';

interface Recording {
  commits: { label: string }[];
  commitEphemeralCount: number;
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
      selectionColor: 0x0d99ffff,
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
      fn(graph, createTestSceneGraphsByPage(graph, 'page-1'));
      return Promise.resolve();
    },
    commitWithHistoryReceipt: async () => ({ amend: () => {} }),
    commitEditIntents: async () => undefined,
    commitEphemeral: (fn) => {
      rec.commitEphemeralCount++;
      fn();
    },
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
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    subscribe: () => noop,
  };
}

interface PresenceRecorder {
  current: GesturePresence | null;
  setCalls: (GesturePresence | null)[];
  provider: SharedEngineContext['presence'];
}

function makePresence(): PresenceRecorder {
  const rec: PresenceRecorder = {
    current: null,
    setCalls: [],
    provider: undefined as unknown as SharedEngineContext['presence'],
  };
  rec.provider = {
    getLocalPresence: () => rec.current,
    setLocalPresence: (next: GesturePresence | null) => {
      rec.current = next;
      rec.setCalls.push(next);
    },
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
  return rec;
}

interface Setup {
  context: SharedEngineContext;
  graph: SceneGraph;
  localScene: LocalScene;
  drag: NodeDragInteraction;
  state: CanvasStateProvider;
  presence: PresenceRecorder;
  selectedIds: Set<string>;
  rec: Recording;
  canvasRect: DOMRect;
}

const RECT: DOMRect = {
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

/**
 * Build a scene with a draggable rect `r1` at (10,10) 100×100 plus an optional
 * frame and second rect. Callers select the ids they want to drag.
 */
function setup(
  opts: {
    withFrame?: boolean;
    second?: boolean;
    autoLayout?: boolean;
    nodeType?: 'rect' | 'text';
    select: string[];
  } = { select: ['r1'] },
): Setup {
  const graph = createStandaloneSceneGraph();

  if (opts.autoLayout) {
    // Horizontal auto-layout frame with two children laid left→right.
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 200, rotation: 0 },
    });
    graph.addNode({ ...frame, id: 'al' });
    graph.updateComponent('al', 'children', {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        distribution: { mode: 'packed', gap: 10 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c1',
      },
      'al',
    );
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 110, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c2',
      },
      'al',
    );
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 220, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c3',
      },
      'al',
    );
  } else {
    graph.addNode({
      ...createNode(opts.nodeType ?? 'rect', {
        transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
      }),
      id: 'r1',
    });
    if (opts.second) {
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 200, y: 10, width: 100, height: 100, rotation: 0 },
        }),
        id: 'r2',
      });
    }
    if (opts.withFrame) {
      // A frame well away from r1's start so dwell enters it deliberately.
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 400, y: 0, width: 300, height: 300, rotation: 0 },
        }),
        id: 'f1',
      });
    }
  }

  const selectedIds = new Set<string>(opts.select);
  const rec: Recording = { commits: [], commitEphemeralCount: 0 };
  const state = makeProvider(graph, selectedIds, rec);
  const localScene = new LocalScene(graph);

  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  const presence = makePresence();

  const ctx = {
    app: {} as unknown,
    canvas: document.createElement('canvas'),
    layers: {
      background: {},
      content: {},
      ui: { addChild: vi.fn() },
    } as unknown,
    state,
    presence: presence.provider,
    keyboard: {
      onKeydown: vi.fn(() => () => {}),
      onKeyup: vi.fn(() => () => {}),
    } as unknown,
    dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
    requestRender: vi.fn(),
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    localScene,
    lodFlags: {},
  } as unknown as SharedEngineContext;

  const drag = new NodeDragInteraction(ctx);
  return {
    graph,
    localScene,
    drag,
    state,
    presence,
    selectedIds,
    rec,
    canvasRect: RECT,
    context: ctx,
  };
}

function pdown(
  x: number,
  y: number,
  opts: { altKey?: boolean; shiftKey?: boolean } = {},
): PointerEvent {
  return new PointerEvent('pointerdown', {
    clientX: x,
    clientY: y,
    button: 0,
    pointerId: 1,
    altKey: opts.altKey,
    shiftKey: opts.shiftKey,
  });
}
function pmove(
  x: number,
  y: number,
  opts: { metaKey?: boolean } = {},
): PointerEvent {
  return new PointerEvent('pointermove', {
    clientX: x,
    clientY: y,
    pointerId: 1,
    metaKey: opts.metaKey,
  });
}
function pup(): PointerEvent {
  return new PointerEvent('pointerup', { pointerId: 1 });
}
function pcancel(): PointerEvent {
  return new PointerEvent('pointercancel', { pointerId: 1 });
}

describe('NodeDragInteraction — translation via presence', () => {
  it.each([
    { name: 'the grabbed node', selected: ['r1'], locked: 'r1' },
    {
      name: 'another member of the selection',
      selected: ['r1', 'r2'],
      locked: 'r2',
    },
  ])('does not start when $name is locked', ({ selected, locked }) => {
    const { drag, graph, presence, rec, canvasRect } = setup({
      second: selected.length > 1,
      select: selected,
    });
    graph.updateComponent(locked, 'appearance', { locked: true });

    expect(
      drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect),
    ).toBe(false);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);

    expect(presence.current).toBeNull();
    expect(rec.commits).toHaveLength(0);
    expect(graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
  });

  it('a twitch under the screen drag threshold moves nothing and commits nothing', async () => {
    const { drag, graph, presence, rec, canvasRect } = setup({
      select: ['r1'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(53, 51), { x: 53, y: 51 }, canvasRect);

    expect(drag.hasMovedPastThreshold).toBe(false);
    const override = presence.current?.overrides.get('r1')?.transform;
    if (override) expect(override).toMatchObject({ x: 10, y: 10 });
    await drag.onPointerUp(pup());
    expect(rec.commits).toHaveLength(0);
    expect(graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
  });

  it('a single-node drag writes a local presence override, NOT the graph', () => {
    const { drag, graph, presence, rec, canvasRect } = setup({
      select: ['r1'],
    });

    // Grab r1's interior (it's selected → grabbable from anywhere inside).
    expect(
      drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect),
    ).toBe(true);
    // Drag by (+40, +30). Cursor world == client at scale 1.
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);

    // Presence reflects the in-flight drag.
    expect(presence.current).not.toBeNull();
    expect(presence.current!.kind).toBe('drag');
    // A drag override carries the FULL transform (committed w/h/rotation + WORLD x/y).
    expect(presence.current!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 40,
    });

    // Graph transform is UNTOUCHED mid-drag.
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);
    expect(graph.getNode('r1')!.components.transform.y).toBe(10);
    expect(rec.commits).toHaveLength(0);
    expect(rec.commitEphemeralCount).toBe(0);
  });

  it('multi-select drag writes one override per node (each local to its parent)', () => {
    const { drag, presence, graph, canvasRect } = setup({
      second: true,
      select: ['r1', 'r2'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(70, 70), { x: 70, y: 70 }, canvasRect);

    const ov = presence.current!.overrides;
    // r1: start (10,10) + delta (20,20) = (30,30) local (root parent).
    expect(ov.get('r1')!.transform).toMatchObject({ x: 30, y: 30 });
    // r2: start (200,10) + delta (20,20) = (220,30).
    expect(ov.get('r2')!.transform).toMatchObject({ x: 220, y: 30 });
    expect(graph.getNode('r2')!.components.transform.x).toBe(200);
  });
});

describe('NodeDragInteraction — Auto Layout structural drag', () => {
  it('shows a blue slot for an unchanged order and clears it on cancellation', async () => {
    const { drag, context, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(65, 50), { x: 65, y: 50 }, canvasRect);
    const marks = () =>
      collectAutoLayoutCanvasChrome({ context, pointer: null }).marks;
    expect(marks()).toContainEqual(
      expect.objectContaining({ kind: 'insertion-slot', color: 0x0d99ffff }),
    );
    await drag.onPointerUp(new PointerEvent('pointercancel'));
    // The selected child's parent outline persists; only the drag slot clears.
    expect(marks()).toEqual([
      expect.objectContaining({ kind: 'content-dash', color: 0x0d99ffff }),
    ]);
  });

  it.each([
    {
      direction: 'horizontal' as const,
      wrap: false,
      point: { x: 350, y: 50 },
      segment: [
        { x: 215, y: 0 },
        { x: 215, y: 100 },
      ],
    },
    {
      direction: 'vertical' as const,
      wrap: false,
      point: { x: 50, y: 350 },
      segment: [
        { x: 0, y: 215 },
        { x: 100, y: 215 },
      ],
    },
    {
      direction: 'horizontal' as const,
      wrap: true,
      point: { x: 150, y: 150 },
      segment: [
        { x: 0, y: 110 },
        { x: 0, y: 210 },
      ],
    },
  ])(
    'keeps $direction Wrap=$wrap marker, live order and commit on one slot',
    async ({ direction, wrap, point, segment }) => {
      const { drag, graph, context, localScene, canvasRect } = setup({
        autoLayout: true,
        select: ['c1'],
      });
      graph.updateComponent('al', 'transform', {
        width: wrap ? 220 : direction === 'vertical' ? 200 : 400,
        height: 400,
      });
      graph.updateComponent('al', 'children', {
        flexLayout: {
          ...graph.getNode('al')!.components.children!.flexLayout!,
          direction,
          wrap,
          counterAxis: { mode: 'auto', gap: 10 },
        },
      });
      if (direction === 'vertical') {
        graph.updateComponent('c2', 'transform', { x: 0, y: 110 });
        graph.updateComponent('c3', 'transform', { x: 0, y: 220 });
      } else if (wrap)
        graph.updateComponent('c3', 'transform', { x: 0, y: 110 });
      drag.beginDragFor(pdown(50, 50), 'c1', { x: 50, y: 50 });
      drag.onPointerMove(pmove(point.x, point.y), point, canvasRect);
      const marker = readAutoLayoutInsertion(context)!;
      expect(marker).toMatchObject({
        flowSlot: 2,
        structuralIndex: 2,
        segment,
      });
      expect(
        localScene.getEffectiveChildEntries('al').map(({ id }) => id),
      ).toEqual(['c2', 'c3', 'c1']);
      await drag.onPointerUp(pup());
      expect(graph.getChildIds('al')[marker.structuralIndex]).toBe('c1');
      expect(readAutoLayoutInsertion(context)).toBeNull();
    },
  );

  it('uses exact solver Wrap membership when negative counter gaps make rows coincide', async () => {
    const { drag, graph, context, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    graph.updateComponent('al', 'transform', { width: 100 });
    graph.updateComponent('al', 'children', {
      flexLayout: {
        ...graph.getNode('al')!.components.children!.flexLayout!,
        wrap: true,
        counterAxis: { mode: 'auto', gap: -100 },
      },
    });
    graph.updateComponent('c2', 'transform', { x: 0, y: 0 });
    graph.updateComponent('c3', 'transform', { x: 0, y: 0 });
    drag.beginDragFor(pdown(50, 50), 'c1', { x: 50, y: 50 });
    drag.onPointerMove(pmove(75, 50), { x: 75, y: 50 }, canvasRect);
    const marker = readAutoLayoutInsertion(context)!;
    expect(marker).toMatchObject({ flowSlot: 1, structuralIndex: 1 });
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(['c2', 'c1', 'c3']);
    expect(graph.getChildIds('al')[marker.structuralIndex]).toBe('c1');
  });

  it('uses transformed parent axes for target, slot, sibling preview and commit', async () => {
    const { drag, graph, context, presence, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    graph.updateComponent('al', 'transform', {
      x: 500,
      y: 100,
      rotation: 90,
      skew: 20,
    });
    const affine = transformAffine(graph.getNode('al')!.components.transform);
    const start = mapAffinePoint(affine, { x: 50, y: 50 });
    const point = mapAffinePoint(affine, { x: 350, y: 50 });
    drag.beginDragFor(pdown(start.x, start.y), 'c1', start);
    drag.onPointerMove(pmove(point.x, point.y), point, canvasRect);
    const marker = readAutoLayoutInsertion(context)!;
    expect(marker).toMatchObject({
      parentId: 'al',
      flowSlot: 2,
      structuralIndex: 2,
    });
    const expected = [
      { x: 215, y: 0 },
      { x: 215, y: 100 },
    ].map((point) => mapAffinePoint(affine, point));
    marker.segment.forEach((point, index) => {
      expect(point.x).toBeCloseTo(expected[index]!.x);
      expect(point.y).toBeCloseTo(expected[index]!.y);
    });
    const center = mapAffinePoint(affine, { x: 50, y: 50 });
    expect(presence.current!.overrides.get('c2')!.transform!.x).toBeCloseTo(
      center.x - 50,
    );
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')[marker.structuralIndex]).toBe('c1');
    expect(graph.getNode('c2')!.components.transform.x).toBeCloseTo(0);
    expect(graph.getNode('c2')!.components.transform.y).toBeCloseTo(0);
  });

  it('clears the old slot on target change and publishes the new empty-frame slot after dwell', async () => {
    vi.useFakeTimers();
    try {
      const { drag, graph, context, canvasRect } = setup({
        autoLayout: true,
        select: ['c1'],
      });
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 500, y: 0, width: 400, height: 200 },
          children: {
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
            },
          },
        }),
        id: 'destination',
      });
      drag.beginDragFor(pdown(50, 50), 'c1', { x: 50, y: 50 });
      drag.onPointerMove(pmove(70, 50), { x: 70, y: 50 }, canvasRect);
      expect(readAutoLayoutInsertion(context)?.parentId).toBe('al');
      drag.onPointerMove(pmove(600, 50), { x: 600, y: 50 }, canvasRect);
      expect(readAutoLayoutInsertion(context)).toBeNull();
      vi.advanceTimersByTime(50);
      const marker = readAutoLayoutInsertion(context)!;
      expect(marker).toMatchObject({
        parentId: 'destination',
        flowSlot: 0,
        structuralIndex: 0,
      });
      await drag.onPointerUp(pup());
      expect(graph.getChildIds('destination')[marker.structuralIndex]).toBe(
        'c1',
      );
      expect(readAutoLayoutInsertion(context)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['lock', 'instance', 'instance-ancestor'] as const)(
    'suppresses structural slots for %s',
    (restriction) => {
      const { drag, graph, context, canvasRect } = setup({
        autoLayout: true,
        select: ['c1'],
      });
      drag.beginDragFor(pdown(50, 50), 'c1', { x: 50, y: 50 });
      drag.onPointerMove(pmove(70, 50), { x: 70, y: 50 }, canvasRect);
      expect(readAutoLayoutInsertion(context)).not.toBeNull();
      if (restriction === 'lock')
        graph.updateComponent('al', 'appearance', { locked: true });
      else if (restriction === 'instance')
        graph.updateComponent('al', 'instance', {
          componentSetId: 'set',
          variantId: 'variant',
        });
      else {
        graph.addNode({
          ...createNode('frame', {
            instance: { componentSetId: 'set', variantId: 'variant' },
          }),
          id: 'instance',
        });
        graph.moveNode('al', 'instance');
      }
      expect(
        collectAutoLayoutCanvasChrome({ context, pointer: null }).marks,
      ).toEqual([]);
      drag.onPointerMove(pmove(100, 50), { x: 100, y: 50 }, canvasRect);
      expect(readAutoLayoutInsertion(context)).toBeNull();
      drag.destroy();
    },
  );

  it('keeps a root-only child outside Auto Layout after dwelling over it', () => {
    vi.useFakeTimers();
    try {
      const { drag, graph, context, localScene, canvasRect, selectedIds } =
        setup({ autoLayout: true, select: [] });
      graph.addNode({
        ...createNode('slice', {
          transform: { x: 500, y: 0, width: 100, height: 100 },
        }),
        id: 'slice',
      });
      selectedIds.add('slice');
      drag.beginDragFor(pdown(550, 50), 'slice', { x: 550, y: 50 });
      drag.onPointerMove(pmove(100, 50), { x: 100, y: 50 }, canvasRect);
      vi.advanceTimersByTime(50);
      expect(localScene.getEffectiveParentId('slice')).toBeNull();
      expect(readAutoLayoutInsertion(context)).toBeNull();
      drag.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['nested', 'foreground'] as const)(
    'drops into a %s ordinary frame before the Auto Layout behind it',
    async (placement) => {
      vi.useFakeTimers();
      try {
        const { drag, graph, context, localScene, selectedIds, canvasRect } =
          setup({ autoLayout: true, select: [] });
        graph.addNode(
          {
            ...createNode('frame', {
              transform: { x: 30, y: 30, width: 200, height: 140 },
            }),
            id: 'ordinary',
          },
          placement === 'nested' ? 'al' : undefined,
        );
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 500, y: 30, width: 40, height: 40 },
          }),
          id: 'external',
        });
        selectedIds.add('external');
        drag.beginDragFor(pdown(520, 50), 'external', { x: 520, y: 50 });
        drag.onPointerMove(pmove(80, 80), { x: 80, y: 80 }, canvasRect);
        vi.advanceTimersByTime(50);
        expect(localScene.getEffectiveParentId('external')).toBe('ordinary');
        expect(readAutoLayoutInsertion(context)).toBeNull();
        await drag.onPointerUp(pup());
        expect(graph.getNode('external')!.parentId).toBe('ordinary');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    {
      name: 'before first child',
      point: { x: 20, y: 50 },
      anchors: false,
      flowSlot: 0,
      structuralIndex: 0,
      markerX: 0,
    },
    {
      name: 'middle with excluded anchors',
      point: { x: 100, y: 50 },
      anchors: true,
      flowSlot: 1,
      structuralIndex: 3,
      markerX: 105,
    },
  ])(
    'quick release commits the chosen slot $name without advancing dwell',
    async ({ point, anchors, flowSlot, structuralIndex, markerX }) => {
      vi.useFakeTimers();
      try {
        const { drag, graph, context, state, selectedIds, canvasRect } = setup({
          autoLayout: true,
          select: [],
        });
        if (anchors) {
          graph.addNode(
            {
              ...createNode('rect', {
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  participation: 'absolute',
                },
              }),
              id: 'absolute',
            },
            'al',
            0,
          );
          graph.addNode(
            {
              ...createNode('rect', { appearance: { visible: false } }),
              id: 'hidden',
            },
            'al',
            2,
          );
        }
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 500, y: 30, width: 40, height: 40 },
          }),
          id: 'external',
        });
        selectedIds.add('external');
        const commit = state.commit;
        const observed = vi.fn(() => {
          expect(
            context.localScene.getEffectiveChildEntries('al')[structuralIndex]
              ?.id,
          ).toBe('external');
          return readAutoLayoutInsertion(context);
        });
        state.commit = (...args) => {
          observed();
          return commit(...args);
        };
        drag.beginDragFor(pdown(520, 50), 'external', { x: 520, y: 50 });
        drag.onPointerMove(pmove(point.x, point.y), point, canvasRect);
        expect(readAutoLayoutInsertion(context)).toBeNull();
        await drag.onPointerUp(pup());
        expect(observed).toHaveReturnedWith(
          expect.objectContaining({
            parentId: 'al',
            flowSlot,
            structuralIndex,
            segment: [
              { x: markerX, y: 0 },
              { x: markerX, y: 100 },
            ],
          }),
        );
        expect(graph.getChildIds('al')[structuralIndex]).toBe('external');
        if (anchors)
          expect(graph.getChildIds('al')).toEqual([
            'absolute',
            'c1',
            'hidden',
            'external',
            'c2',
            'c3',
          ]);
        expect(readAutoLayoutInsertion(context)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('moves selected siblings as one contiguous ordered run', async () => {
    const { drag, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1', 'c2'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(360, 50), { x: 360, y: 50 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(graph.getChildIds('al')).toEqual(['c3', 'c1', 'c2']);
  });

  it('lets a child leave its Auto Layout frame for the canvas root', async () => {
    const { drag, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(700, 400), { x: 700, y: 400 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(graph.getNode('c1')?.parentId).toBeNull();
  });

  it('releases every flow projection before leaving an Auto Layout frame', async () => {
    const { drag, localScene, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);
    expect(localScene.isReordered('c1')).toBe(true);
    drag.onPointerMove(pmove(700, 400), { x: 700, y: 400 }, canvasRect);

    expect(localScene.isReordered('c1')).toBe(false);
    expect(localScene.isReordered('c2')).toBe(false);
    expect(localScene.isReordered('c3')).toBe(false);
    await drag.onPointerUp(pup());
  });

  it('reorders only visible flow children and leaves excluded siblings in their structural slots', async () => {
    const { drag, graph, context, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    const excluded = (
      id: string,
      layoutChild: typeof DEFAULT_FLEX_ITEM_LAYOUT,
      visible = true,
    ) => ({
      ...createNode('rect', {
        transform: { x: 350, y: 120, width: 20, height: 20, rotation: 0 },
        layoutChild,
        appearance: { visible },
      }),
      id,
    });
    graph.addNode(
      excluded('absolute-before', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        participation: 'absolute',
      }),
      'al',
      0,
    );
    graph.addNode(
      excluded('hidden-between', DEFAULT_FLEX_ITEM_LAYOUT, false),
      'al',
      2,
    );
    graph.addNode(
      excluded('absolute-after', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        participation: 'absolute',
      }),
      'al',
    );

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(360, 50), { x: 360, y: 50 }, canvasRect);
    const marker = readAutoLayoutInsertion(context)!;
    expect(marker).toMatchObject({ flowSlot: 2, structuralIndex: 4 });
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')[marker.structuralIndex]).toBe('c1');

    expect(graph.getChildIds('al')).toEqual([
      'absolute-before',
      'c2',
      'hidden-between',
      'c3',
      'c1',
      'absolute-after',
    ]);
  });

  it('does not enter flow reorder for an absolute child', async () => {
    const { drag, graph, localScene, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    graph.updateComponent('c1', 'layoutChild', {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      participation: 'absolute',
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);

    expect(localScene.isReordered('c1')).toBe(false);
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(['c1', 'c2', 'c3']);
  });

  it('does not enter flow reorder when the dragged child becomes hidden', async () => {
    const { drag, graph, localScene, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    graph.updateComponent('c1', 'appearance', { visible: false });

    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);

    expect(localScene.isReordered('c1')).toBe(false);
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(['c1', 'c2', 'c3']);
  });
});

describe('NodeDragInteraction — reparent on dwell via LocalScene', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('dwelling over a frame reparents via LocalScene (no graph moveNode)', () => {
    const { drag, localScene, graph, presence, canvasRect } = setup({
      withFrame: true,
      select: ['r1'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    // Drag r1 well into the frame f1 (at 400..700, 0..300). Move r1's box so it
    // overlaps the frame past the threshold.
    drag.onPointerMove(pmove(500, 150), { x: 500, y: 150 }, canvasRect);

    // Dwell scheduled but not yet fired — no reparent claim yet.
    expect(localScene.isReparented('r1')).toBe(false);

    vi.advanceTimersByTime(50);

    // Dwell fired → LocalScene reparent claim, graph parent unchanged.
    expect(localScene.isReparented('r1')).toBe(true);
    expect(localScene.getEffectiveParentId('r1')).toBe('f1');
    expect(graph.getNode('r1')!.parentId).toBeNull();

    // Presence x/y are WORLD (parent-agnostic — the body backends convert to their
    // own local frame; see NodeTransformOverride). The reparent into f1 is carried
    // by the LocalScene claim (asserted above), NOT by re-anchoring the override.
    const ov = presence.current!.overrides.get('r1')!;
    // grab cursor (50,50), node start world (10,10) → drag delta (450,100).
    // r1 target WORLD = (460,110) — verbatim, no frame-origin subtraction.
    expect(ov.transform!.x).toBe(460);
    expect(ov.transform!.y).toBe(110);
  });
});

describe('NodeDragInteraction — drag OUT of a frame to root', () => {
  function frameChildSetup() {
    const graph = createStandaloneSceneGraph();
    // Frame at (300,0) 300×300 with a child at frame-local (10,10) 80×80
    // (world (310,10)).
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 300, y: 0, width: 300, height: 300, rotation: 0 },
      }),
      id: 'fA',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 10, width: 80, height: 80, rotation: 0 },
        }),
        id: 'child',
      },
      'fA',
    );

    const selectedIds = new Set<string>(['child']);
    const rec: Recording = { commits: [], commitEphemeralCount: 0 };
    const state = makeProvider(graph, selectedIds, rec);
    const localScene = new LocalScene(graph);
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    const presence = makePresence();
    const ctx = {
      app: {},
      canvas: document.createElement('canvas'),
      layers: { background: {}, content: {}, ui: { addChild: vi.fn() } },
      state,
      presence: presence.provider,
      keyboard: {
        onKeydown: vi.fn(() => () => {}),
        onKeyup: vi.fn(() => () => {}),
      },
      dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
      getPlugin: (name: string) =>
        name === 'snap'
          ? { setGuides: vi.fn(), clearGuides: vi.fn() }
          : undefined,
      requestRender: vi.fn(),
      textEditing: null,
      worldTransformCache: new WorldTransformCache(),
      spatialIndex,
      localScene,
      lodFlags: {},
    } as unknown as SharedEngineContext;
    return {
      graph,
      localScene,
      presence,
      rec,
      drag: new NodeDragInteraction(ctx),
    };
  }

  it('previews a claim to root (null) — no graph write — and commits the moveNode on up', async () => {
    const { graph, localScene, drag } = frameChildSetup();

    // Grab child at world center (350,50), drag far left to empty canvas (50,200).
    drag.onPointerDown(pdown(350, 50), { x: 350, y: 50 }, RECT);
    drag.onPointerMove(pmove(50, 200), { x: 50, y: 200 }, RECT);

    // Leaving the frame is IMMEDIATE — claim to root, graph untouched.
    expect(localScene.isReparented('child')).toBe(true);
    expect(localScene.getEffectiveParentId('child')).toBeNull();
    expect(graph.getNode('child')!.parentId).toBe('fA');

    await drag.onPointerUp(pup());

    // Committed to root with world-space coords (no longer frame-local).
    expect(graph.getNode('child')!.parentId).toBeNull();
    // grab (350,50), node start world (310,10) → delta (-300,150).
    // target world = (10,160); root-local == world.
    expect(graph.getNode('child')!.components.transform.x).toBe(10);
    expect(graph.getNode('child')!.components.transform.y).toBe(160);
  });

  function groupChildSetup() {
    const graph = createStandaloneSceneGraph();
    // Group at (300,0) 300×300 holding a single child at group-local (10,10).
    // A group cannot exist empty, so dragging its only child out must remove it.
    graph.addNode({
      ...createNode('group', {
        transform: { x: 300, y: 0, width: 300, height: 300, rotation: 0 },
      }),
      id: 'g1',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 10, width: 80, height: 80, rotation: 0 },
        }),
        id: 'child',
      },
      'g1',
    );

    const selectedIds = new Set<string>(['child']);
    const rec: Recording = { commits: [], commitEphemeralCount: 0 };
    const state = makeProvider(graph, selectedIds, rec);
    const localScene = new LocalScene(graph);
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    const presence = makePresence();
    const ctx = {
      app: {},
      canvas: document.createElement('canvas'),
      layers: { background: {}, content: {}, ui: { addChild: vi.fn() } },
      state,
      presence: presence.provider,
      keyboard: {
        onKeydown: vi.fn(() => () => {}),
        onKeyup: vi.fn(() => () => {}),
      },
      dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
      getPlugin: (name: string) =>
        name === 'snap'
          ? { setGuides: vi.fn(), clearGuides: vi.fn() }
          : undefined,
      requestRender: vi.fn(),
      textEditing: null,
      worldTransformCache: new WorldTransformCache(),
      spatialIndex,
      localScene,
      lodFlags: {},
    } as unknown as SharedEngineContext;
    return {
      graph,
      localScene,
      presence,
      rec,
      drag: new NodeDragInteraction(ctx),
    };
  }

  it('dragging a group’s only child out to root removes the now-empty group on commit', async () => {
    const { graph, drag } = groupChildSetup();

    // Grab child at world center (350,50), drag far to empty canvas (50,200).
    drag.onPointerDown(pdown(350, 50), { x: 350, y: 50 }, RECT);
    drag.onPointerMove(pmove(50, 200), { x: 50, y: 200 }, RECT);

    await drag.onPointerUp(pup());

    // Child reparented to root and survives; the emptied group is gone.
    expect(graph.getNode('child')!.parentId).toBeNull();
    expect(graph.getNode('g1')).toBeUndefined();
  });
});

describe('NodeDragInteraction — reorder in auto-layout via LocalScene', () => {
  it('Alt-drag multi-selection commits the merged preview order', async () => {
    const { drag, localScene, graph, rec, canvasRect } = setup({
      autoLayout: true,
      select: ['c1', 'c2'],
    });

    drag.onPointerDown(
      pdown(50, 50, { altKey: true }),
      { x: 50, y: 50 },
      canvasRect,
    );
    // Cross the duplication threshold, then move the primary copy beyond the
    // secondary copy. The merged preview reverses their preparation order.
    drag.onPointerMove(pmove(60, 60), { x: 60, y: 60 }, canvasRect);
    drag.onPointerMove(pmove(500, 60), { x: 500, y: 60 }, canvasRect);

    const stagedIds = [...localScene.ghostIds()];
    expect(stagedIds).toHaveLength(2);
    const previewOrder = localScene
      .getEffectiveChildEntries('al')
      .map(({ id }) => id);
    expect(previewOrder.filter((id) => stagedIds.includes(id))).toEqual([
      stagedIds[1],
      stagedIds[0],
    ]);

    await drag.onPointerUp(pup());

    expect(graph.getChildIds('al')).toEqual(previewOrder);
    expect(rec.commits).toEqual([{ label: 'Move' }]);
  });

  it('dragging a child past a sibling midpoint writes the owned local projection', () => {
    const { drag, localScene, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    // c1 sits at local x 0..100; c2 at 110..210 (mid 160), c3 at 220..320.
    // Grab c1 at its center (world 50,50) and drag right past c2's midpoint.
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);

    // c1 reordered in the overlay; graph child order is untouched.
    expect(localScene.isReordered('c1')).toBe(true);
    expect(graph.getChildIds('al')).toEqual(['c1', 'c2', 'c3']);

    // The merged child view places c1 after c2 (and/or c3) per midpoint logic.
    const merged = localScene.getEffectiveChildEntries('al').map((e) => e.id);
    expect(merged).not.toEqual(['c1', 'c2', 'c3']);
    expect(merged.indexOf('c1')).toBeGreaterThan(merged.indexOf('c2'));
  });

  it('publishes presence overrides for DISPLACED siblings at their reflowed flow positions (live gap)', () => {
    const { drag, presence, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    // Grab c1 at its center (world 50,50), drag right so its parent-local target
    // (200) sits past c2's midpoint (160) but before c3's midpoint (270). The
    // midpoint reorder lands c1 between them → merged order [c2, c1, c3].
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);

    const ov = presence.current!.overrides;

    // The single presence publish carries the dragged node AND every displaced
    // sibling — not the dragged node alone.
    expect(ov.has('c1')).toBe(true);
    expect(ov.has('c2')).toBe(true);
    expect(ov.has('c3')).toBe(true);

    // Reflowed flow of the merged order [c2, c1, c3] (gap 10, no padding):
    //   c2 → local x 0, c1 → local x 110, c3 → local x 220.
    // The DISPLACED siblings sit at their resolved flow slots — opening a gap.
    expect(ov.get('c2')!.transform).toMatchObject({ x: 0, y: 0 });
    expect(ov.get('c3')!.transform).toMatchObject({ x: 220, y: 0 });

    // The DRAGGED node keeps its cursor-following float (NOT a flow slot): it
    // floats over the gap its target slot opens. Grab cursor (50,50), node start
    // world (0,0) → drag delta to (250,50) means target world (200,0); local to
    // frame at origin = (200,0). It is NOT pinned to its flow slot x=220.
    expect(ov.get('c1')!.transform!.x).toBe(200);
    expect(ov.get('c1')!.transform!.y).toBe(0);

    // Graph transforms untouched mid-drag.
    expect(graph.getNode('c2')!.components.transform.x).toBe(110);
    expect(graph.getNode('c3')!.components.transform.x).toBe(220);
  });
});

describe('NodeDragInteraction — single commit + cancel semantics', () => {
  it('batches every selected-node write into one graph transaction', async () => {
    const { drag, graph, canvasRect } = setup({
      second: true,
      select: ['r1', 'r2'],
    });
    const batchUpdate = vi.spyOn(graph, 'batchUpdate');

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(batchUpdate).toHaveBeenCalledOnce();
  });

  it('pointerup commits exactly one labeled atomic and clears overlays', async () => {
    const { drag, graph, presence, localScene, rec, canvasRect } = setup({
      select: ['r1'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    await drag.onPointerUp(pup());

    // Exactly one commit, labeled 'Move'. No ephemeral writes ever.
    expect(rec.commits).toEqual([{ label: 'Move' }]);
    expect(rec.commitEphemeralCount).toBe(0);

    // Final transform landed in the graph.
    expect(graph.getNode('r1')!.components.transform.x).toBe(50);
    expect(graph.getNode('r1')!.components.transform.y).toBe(40);

    // Overlays cleared.
    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('pointercancel makes NO commit and leaves the graph untouched', async () => {
    const { drag, graph, presence, localScene, rec, canvasRect } = setup({
      select: ['r1'],
    });

    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    await drag.onPointerUp(pcancel());

    expect(rec.commits).toHaveLength(0);
    // Graph snapped back (never touched).
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);
    expect(graph.getNode('r1')!.components.transform.y).toBe(10);
    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('clears gesture state when the final document write fails', async () => {
    const { drag, state, presence, localScene, canvasRect } = setup({
      select: ['r1'],
    });
    state.commit = vi.fn(async () => {
      throw new Error('commit failed');
    });
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);

    await expect(drag.onPointerUp(pup())).rejects.toThrow('commit failed');

    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('clears an active gesture when the interaction is destroyed', () => {
    const { drag, presence, localScene, canvasRect } = setup({
      select: ['r1'],
    });
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    expect(presence.current).not.toBeNull();

    drag.destroy();

    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('a zero-distance click (pointerdown → up, NO move) does NOT commit or touch the graph', async () => {
    const { drag, graph, presence, localScene, rec, canvasRect } = setup({
      select: ['r1'],
    });

    // Grab r1 but never move — a pure select. `beginDrag` arms moveState on
    // pointerdown for any hit node, so this exercises the zero-distance guard.
    expect(
      drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect),
    ).toBe(true);
    await drag.onPointerUp(pup());

    // NO commit: writing the node's unchanged transform would be a CRDT no-op that
    // still re-serializes it — so render-core re-bakes the node's tiles on EVERY
    // click — AND pushes a spurious 'Move' entry onto the undo stack. The transform
    // stays put and the overlays are cleared.
    expect(rec.commits).toHaveLength(0);
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);
    expect(graph.getNode('r1')!.components.transform.y).toBe(10);
    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('a reparent preview commits as a real moveNode on pointerup', async () => {
    vi.useFakeTimers();
    try {
      const { drag, graph, canvasRect } = setup({
        withFrame: true,
        select: ['r1'],
      });
      drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
      drag.onPointerMove(pmove(500, 150), { x: 500, y: 150 }, canvasRect);
      vi.advanceTimersByTime(50);
      await drag.onPointerUp(pup());

      // Real reparent landed; r1 now lives under f1 with frame-local coords.
      // target world (460,110) → local to f1 (400,0) = (60,110).
      expect(graph.getNode('r1')!.parentId).toBe('f1');
      expect(graph.getNode('r1')!.components.transform.x).toBe(60);
      expect(graph.getNode('r1')!.components.transform.y).toBe(110);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('NodeDragInteraction — alt-duplicate', () => {
  it('Alt-drags text through a transient ghost and materializes an independent document', async () => {
    const { drag, graph, localScene, rec, canvasRect } = setup({
      select: ['r1'],
      nodeType: 'text',
    });
    const before = graph.getRootIds().length;

    drag.onPointerDown(
      pdown(50, 50, { altKey: true }),
      { x: 50, y: 50 },
      canvasRect,
    );
    drag.onPointerMove(pmove(60, 60), { x: 60, y: 60 }, canvasRect);

    const copyId = [...localScene.ghostIds()].find((id) => id !== 'r1')!;
    expect([...localScene.ghostIds()]).toHaveLength(1);
    expect(graph.getRootIds()).toHaveLength(before);

    drag.onPointerMove(pmove(90, 90), { x: 90, y: 90 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(rec.commits).toEqual([{ label: 'Move' }]);
    expect(graph.getNode(copyId)?.components.text).toBeDefined();
    expect(graph.getNode(copyId)!.components.text!.doc).not.toBe(
      graph.getNode('r1')!.components.text!.doc,
    );
  });

  it('discards an Alt-drag copy returned to its staged start without a commit', async () => {
    const { drag, graph, localScene, presence, selectedIds, rec, canvasRect } =
      setup({ select: ['r1'] });
    const before = new Map(
      [...graph.getAllNodes()].map(([id, node]) => [id, structuredClone(node)]),
    );

    drag.onPointerDown(
      pdown(50, 50, { altKey: true }),
      { x: 50, y: 50 },
      canvasRect,
    );
    drag.onPointerMove(pmove(60, 60), { x: 60, y: 60 }, canvasRect);
    drag.onPointerMove(pmove(100, 100), { x: 100, y: 100 }, canvasRect);
    drag.onPointerMove(pmove(60, 60), { x: 60, y: 60 }, canvasRect);

    expect([...localScene.ghostIds()]).toHaveLength(1);
    await drag.onPointerUp(pup());

    expect(graph.getAllNodes()).toEqual(before);
    expect(selectedIds).toEqual(new Set(['r1']));
    expect([...localScene.ghostIds()]).toHaveLength(0);
    expect(localScene.isEmpty()).toBe(true);
    expect(presence.current).toBeNull();
    expect(rec.commits).toHaveLength(0);
    expect(rec.commitEphemeralCount).toBe(0);
  });

  it('alt-drag previews a transient copy and materializes it on pointerup', async () => {
    const { drag, graph, localScene, presence, rec, canvasRect } = setup({
      select: ['r1'],
    });
    const before = graph.getRootIds().length;

    drag.onPointerDown(
      pdown(50, 50, { altKey: true }),
      { x: 50, y: 50 },
      canvasRect,
    );
    // First move crosses the threshold → duplication consumed, drag target swaps.
    drag.onPointerMove(pmove(60, 60), { x: 60, y: 60 }, canvasRect);
    // Second move drags the copy.
    drag.onPointerMove(pmove(90, 90), { x: 90, y: 90 }, canvasRect);

    // Threshold-cross is projection-only; the document is still untouched.
    expect(graph.getRootIds().length).toBe(before);

    // Presence now overrides the COPY (the new primary), not the original.
    const copyId = [...localScene.ghostIds()].find((id) => id !== 'r1')!;
    expect(presence.current!.overrides.has(copyId)).toBe(true);
    // Original stays put in the graph.
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);

    await drag.onPointerUp(pup());

    expect(rec.commits).toEqual([{ label: 'Move' }]);
    expect(graph.getRootIds().length).toBe(before + 1);
    expect(graph.getNode(copyId)?.components.transform).toMatchObject({
      x: 40,
      y: 40,
    });
    expect(localScene.isEmpty()).toBe(true);
  });
});

describe('NodeDragInteraction — snap feeds presence', () => {
  it('a snapped drag adjusts the presence override (not the graph)', () => {
    const { drag, graph, presence, canvasRect } = setup({
      second: true,
      select: ['r1'],
    });
    // r2 sits at x=200. Drag r1 so its left edge lands at ~197 → within the 6px
    // threshold of r2's left edge (200) → snaps to 200.
    drag.onPointerDown(pdown(50, 50), { x: 50, y: 50 }, canvasRect);
    // Move so r1's new x = 197 (delta dx from start 10 → +187, cursor 50→237).
    drag.onPointerMove(pmove(237, 50), { x: 237, y: 50 }, canvasRect);

    // Snapped to 200 in the override; graph untouched.
    expect(presence.current!.overrides.get('r1')!.transform!.x).toBe(200);
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);
  });
});
