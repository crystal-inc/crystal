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
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { EMPTY_MODIFIERS, normalizeCanvasModifiers } from '@repo/shared';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { NodeDragInteraction } from '../../src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction';
import {
  startCanvasNodeDrag,
  type CanvasNodeDragSession,
  type DragSample,
} from '../../src/interactions/gestures/NodeDragInteraction/CanvasNodeDragSession';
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
  graph: SceneGraph;
  localScene: LocalScene;
  drag: NodeDragInteraction;
  ctx: SharedEngineContext;
  state: CanvasStateProvider;
  presence: PresenceRecorder;
  selectedIds: Set<string>;
  rec: Recording;
  canvasRect: DOMRect;
  /**
   * Deliver a real modifier keydown/keyup to whatever the gesture subscribed.
   *
   * The window is the only thing that tells a held Option apart from a moved
   * pointer, so a test that can only send `pointermove` cannot ask whether the
   * KEY alone changes the mode — it would always be answering with a movement
   * the user did not make.
   */
  fireKeydown: (e: Partial<KeyboardEvent>) => void;
  fireKeyup: (e: Partial<KeyboardEvent>) => void;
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
    componentSet?: boolean;
    insideInstance?: boolean;
    nodeType?: 'rect' | 'text' | 'section';
    select: string[];
  } = { select: ['r1'] },
): Setup {
  const graph = createStandaloneSceneGraph();

  if (opts.componentSet) {
    // A ComponentSet `cs` at the page root holding one variant `v1`. The set
    // sits at a non-zero origin so a copy that forgot to carry the variant out
    // of the set's local space would land somewhere visibly wrong.
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 50, width: 200, height: 200, rotation: 0 },
      }),
      id: 'cs',
    });
    graph.updateComponent('cs', 'componentSet', { defaultVariantId: '' });
    graph.updateComponent('cs', 'children', {});
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
        }),
        id: 'v1',
      },
      'cs',
    );
    graph.updateComponent('v1', 'componentVariant', { coordinates: {} });
    graph.updateComponent('cs', 'componentSet', { defaultVariantId: 'v1' });
    // One child INSIDE the variant, so "deep clone of the variant subtree"
    // would be observably different from "an instance of it".
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 5, y: 5, width: 20, height: 20, rotation: 0 },
        }),
        id: 'v1child',
      },
      'v1',
    );
  } else if (opts.insideInstance) {
    // A read-only `instance` that nonetheless HAS a concrete child in the
    // graph. `SceneGraph.addNode` writes the parent link it is handed and
    // checks no placement rule, so this document is constructible — which is
    // exactly why the duplicate terminal has to check before it writes a
    // second one.
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
      }),
      id: 'inst',
    });
    graph.updateComponent('inst', 'instance', {
      componentSetId: 'cs-elsewhere',
      variantId: 'v-elsewhere',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
        }),
        id: 'r1',
      },
      'inst',
    );
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 150, y: 10, width: 100, height: 100, rotation: 0 },
        }),
        id: 'r2',
      },
      'inst',
    );
  } else if (opts.autoLayout) {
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
  const keydownCbs = new Set<(e: KeyboardEvent) => void>();
  const keyupCbs = new Set<(e: KeyboardEvent) => void>();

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
      onKeydown: (cb: (e: KeyboardEvent) => void) => {
        keydownCbs.add(cb);
        return () => keydownCbs.delete(cb);
      },
      onKeyup: (cb: (e: KeyboardEvent) => void) => {
        keyupCbs.add(cb);
        return () => keyupCbs.delete(cb);
      },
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
    ctx,
    state,
    presence,
    selectedIds,
    rec,
    canvasRect: RECT,
    fireKeydown: (e) => {
      for (const cb of keydownCbs) cb(e as KeyboardEvent);
    },
    fireKeyup: (e) => {
      for (const cb of keyupCbs) cb(e as KeyboardEvent);
    },
  };
}

/**
 * Arm the gesture the way the product now arms it.
 *
 * WHICH element a press is on, and what it selects, is `SelectionHandler`'s
 * single answer — this module no longer hit-tests or drills inside its own
 * `onPointerDown`, because two pointing adapters agreed only until one of them
 * changed. These tests are about what the gesture DOES once armed, so they
 * state the resolved origin directly rather than re-deriving it from a
 * pointer position.
 *
 * `rootIds` defaults to the primary alone; a multi-selection drag names the
 * whole set, exactly as the handler snapshots it after applying its selection
 * rule.
 */
function press(
  drag: NodeDragInteraction,
  primaryId: string,
  x: number,
  y: number,
  opts: {
    rootIds?: readonly string[];
    altKey?: boolean;
    shiftKey?: boolean;
  } = {},
): boolean {
  return drag.beginDragFor({
    primaryId,
    rootIds: opts.rootIds ?? [primaryId],
    anchorWorld: { x, y },
  });
}

function pmove(
  x: number,
  y: number,
  opts: { metaKey?: boolean; altKey?: boolean; ctrlKey?: boolean } = {},
): PointerEvent {
  return new PointerEvent('pointermove', {
    clientX: x,
    clientY: y,
    pointerId: 1,
    metaKey: opts.metaKey,
    altKey: opts.altKey,
    ctrlKey: opts.ctrlKey,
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

    expect(press(drag, 'r1', 50, 50, { rootIds: selected })).toBe(false);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);

    expect(presence.current).toBeNull();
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
    expect(press(drag, 'r1', 50, 50)).toBe(true);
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

    press(drag, 'r1', 50, 50);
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
  it('moves selected siblings as one contiguous ordered run', async () => {
    const { drag, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1', 'c2'],
    });

    press(drag, 'c1', 50, 50, { rootIds: ['c1', 'c2'] });
    drag.onPointerMove(pmove(360, 50), { x: 360, y: 50 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(graph.getChildIds('al')).toEqual(['c3', 'c1', 'c2']);
  });

  it('lets a child leave its Auto Layout frame for the canvas root', async () => {
    const { drag, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(700, 400), { x: 700, y: 400 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(graph.getNode('c1')?.parentId).toBeNull();
  });

  it('releases every flow projection before leaving an Auto Layout frame', async () => {
    const { drag, localScene, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);
    expect(localScene.isReordered('c1')).toBe(true);
    drag.onPointerMove(pmove(700, 400), { x: 700, y: 400 }, canvasRect);

    expect(localScene.isReordered('c1')).toBe(false);
    expect(localScene.isReordered('c2')).toBe(false);
    expect(localScene.isReordered('c3')).toBe(false);
    await drag.onPointerUp(pup());
  });

  it('reorders only visible flow children and leaves excluded siblings in their structural slots', async () => {
    const { drag, graph, canvasRect } = setup({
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

    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(360, 50), { x: 360, y: 50 }, canvasRect);
    await drag.onPointerUp(pup());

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

    press(drag, 'c1', 50, 50);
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
    press(drag, 'c1', 50, 50);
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

    press(drag, 'r1', 50, 50);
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
    press(drag, 'child', 350, 50);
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
    press(drag, 'child', 350, 50);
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
    // The state one Undo has to get back to. Recorded here rather than assumed,
    // because the whole claim of the commit below is that it is ONE step away
    // from this. (Undo itself is `doc.atomic`'s, and is asserted against a real
    // undo stack in the product's `surfaceOps` suite — this layer has no doc.)
    const childrenBefore = [...graph.getChildIds('al')];
    expect(childrenBefore).toEqual(['c1', 'c2', 'c3']);

    press(drag, 'c1', 50, 50, { rootIds: ['c1', 'c2'], altKey: true });
    // Cross the duplication threshold, then move the primary copy beyond the
    // secondary copy. The merged preview reverses their preparation order.
    drag.onPointerMove(
      pmove(60, 60, { altKey: true }),
      { x: 60, y: 60 },
      canvasRect,
    );
    drag.onPointerMove(
      pmove(500, 60, { altKey: true }),
      { x: 500, y: 60 },
      canvasRect,
    );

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
    expect(rec.commits).toEqual([{ label: 'Duplicate' }]);
    // The originals kept their identity, their order and their membership —
    // the duplicate ADDED to the flow, it did not rearrange what was there.
    expect(
      graph.getChildIds('al').filter((id) => childrenBefore.includes(id)),
    ).toEqual(childrenBefore);
    // ONE labeled entry for the whole thing. That single atomic is what makes
    // the product-level Undo below a single step.
    expect(rec.commits).toHaveLength(1);
  });

  it('dragging a child past a sibling midpoint writes the owned local projection', () => {
    const { drag, localScene, graph, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });

    // c1 sits at local x 0..100; c2 at 110..210 (mid 160), c3 at 220..320.
    // Grab c1 at its center (world 50,50) and drag right past c2's midpoint.
    press(drag, 'c1', 50, 50);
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
    press(drag, 'c1', 50, 50);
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
  it('pointerup commits exactly one labeled atomic and clears overlays', async () => {
    const { drag, graph, presence, localScene, rec, canvasRect } = setup({
      select: ['r1'],
    });

    press(drag, 'r1', 50, 50);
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

    press(drag, 'r1', 50, 50);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    await drag.onPointerUp(pcancel());

    expect(rec.commits).toHaveLength(0);
    // Graph snapped back (never touched).
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);
    expect(graph.getNode('r1')!.components.transform.y).toBe(10);
    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('a zero-distance click (pointerdown → up, NO move) does NOT commit or touch the graph', async () => {
    const { drag, graph, presence, localScene, rec } = setup({
      select: ['r1'],
    });

    // Grab r1 but never move — a pure select. `beginDrag` arms moveState on
    // pointerdown for any hit node, so this exercises the zero-distance guard.
    expect(press(drag, 'r1', 50, 50)).toBe(true);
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
      press(drag, 'r1', 50, 50);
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

    press(drag, 'r1', 50, 50, { altKey: true });
    drag.onPointerMove(
      pmove(60, 60, { altKey: true }),
      { x: 60, y: 60 },
      canvasRect,
    );

    const copyId = [...localScene.ghostIds()].find((id) => id !== 'r1')!;
    expect([...localScene.ghostIds()]).toHaveLength(1);
    expect(graph.getRootIds()).toHaveLength(before);

    drag.onPointerMove(
      pmove(90, 90, { altKey: true }),
      { x: 90, y: 90 },
      canvasRect,
    );
    await drag.onPointerUp(pup());

    expect(rec.commits).toEqual([{ label: 'Duplicate' }]);
    expect(graph.getNode(copyId)?.components.text).toBeDefined();
    expect(graph.getNode(copyId)!.components.text!.doc).not.toBe(
      graph.getNode('r1')!.components.text!.doc,
    );
  });

  it('discards an Alt-drag copy returned to the point it was grabbed at without a commit', async () => {
    // The copy now travels the SAME distance a Move would, measured from the
    // press, so "back where it started" is the press point rather than
    // wherever the threshold happened to be crossed. Landing a copy exactly on
    // top of its source writes nothing, for the same reason a Move that ends
    // where it began writes nothing: the document would not change.
    const { drag, graph, localScene, presence, selectedIds, rec, canvasRect } =
      setup({ select: ['r1'] });
    const before = new Map(
      [...graph.getAllNodes()].map(([id, node]) => [id, structuredClone(node)]),
    );

    press(drag, 'r1', 50, 50, { altKey: true });
    drag.onPointerMove(
      pmove(60, 60, { altKey: true }),
      { x: 60, y: 60 },
      canvasRect,
    );
    drag.onPointerMove(
      pmove(100, 100, { altKey: true }),
      { x: 100, y: 100 },
      canvasRect,
    );
    drag.onPointerMove(
      pmove(50, 50, { altKey: true }),
      { x: 50, y: 50 },
      canvasRect,
    );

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

    press(drag, 'r1', 50, 50, { altKey: true });
    // First move crosses the threshold → the Duplicate subject appears.
    drag.onPointerMove(
      pmove(60, 60, { altKey: true }),
      { x: 60, y: 60 },
      canvasRect,
    );
    // Second move drags the copy.
    drag.onPointerMove(
      pmove(90, 90, { altKey: true }),
      { x: 90, y: 90 },
      canvasRect,
    );

    // The Duplicate subject is projection-only; the document is still untouched.
    expect(graph.getRootIds().length).toBe(before);

    // Presence now overrides the COPY (the carried root), not the original.
    const copyId = [...localScene.ghostIds()].find((id) => id !== 'r1')!;
    expect(presence.current!.overrides.has(copyId)).toBe(true);
    // Original stays put in the graph.
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);

    await drag.onPointerUp(pup());

    expect(rec.commits).toEqual([{ label: 'Duplicate' }]);
    expect(graph.getRootIds().length).toBe(before + 1);
    // NO THRESHOLD LAG. The copy lands where a Move of the same gesture would
    // have put the source: grabbed at (50,50) with the node at (10,10), a
    // pointer at (90,90) carries it to (50,50). The pre-Task-6 duplicator
    // re-anchored at the threshold crossing and landed on (40,40) instead.
    expect(graph.getNode(copyId)?.components.transform).toMatchObject({
      x: 50,
      y: 50,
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
    press(drag, 'r1', 50, 50);
    // Move so r1's new x = 197 (delta dx from start 10 → +187, cursor 50→237).
    drag.onPointerMove(pmove(237, 50), { x: 237, y: 50 }, canvasRect);

    // Snapped to 200 in the override; graph untouched.
    expect(presence.current!.overrides.get('r1')!.transform!.x).toBe(200);
    expect(graph.getNode('r1')!.components.transform.x).toBe(10);
  });
});

/**
 * The gesture as a SESSION, driven by full samples rather than by DOM events.
 *
 * `NodeDragInteraction` is the adapter that turns pointer and key events into
 * these samples; everything the gesture actually decides — threshold, axis
 * lock, snapping, dwell, auto-layout reorder, sibling reflow, the terminal
 * placement and the single labeled commit — lives behind this interface. These
 * cases state the Move contract at that seam, so a later change to the event
 * plumbing cannot quietly move a rule with it.
 */
const MOVE_MODIFIERS = normalizeCanvasModifiers(EMPTY_MODIFIERS);
const AXIS_LOCK_KEYS = { ...EMPTY_MODIFIERS, shiftKey: true };
const AXIS_LOCK_MODIFIERS = normalizeCanvasModifiers(AXIS_LOCK_KEYS);

function startSession(
  s: Setup,
  primaryId: string,
  anchor: { x: number; y: number },
  rootIds?: readonly string[],
): CanvasNodeDragSession {
  return startCanvasNodeDrag(s.ctx, {
    primaryId,
    rootIds: rootIds ?? [primaryId],
    anchorWorld: anchor,
  });
}

function at(x: number, y: number): DragSample {
  return { pointerWorld: { x, y }, modifiers: MOVE_MODIFIERS };
}

describe('CanvasNodeDragSession — Move', () => {
  it('commits one Move for a travelled gesture and releases the projection', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample({
      pointerWorld: { x: 90, y: 90 },
      modifiers: MOVE_MODIFIERS,
    });
    const outcome = await session.finish();

    expect(outcome).toEqual({
      kind: 'committed',
      operation: 'Move',
      rootIds: ['r1'],
      travelled: true,
    });
    expect(s.rec.commits).toEqual([{ label: 'Move' }]);
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
    // r1 started at (10,10); the pointer travelled (+40,+40).
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
  });

  it('reports a release that never travelled as a click and writes nothing', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    const outcome = await session.finish();

    expect(outcome).toEqual({ kind: 'click' });
    expect(s.rec.commits).toEqual([]);
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
  });

  it('commits a sub-threshold nudge and still reports it as a click', async () => {
    // THE TRANSLATION HAS NO DEAD ZONE. `MIN_DRAG_THRESHOLD` decides whether the
    // gesture COUNTS as a drag; it does not hold the element still until it is
    // crossed. So a pointer nudged half a world unit moves the element, commits
    // a Move — and is still a click as far as the selection is concerned, which
    // is the pair of facts `travelled` exists to keep apart.
    //
    // Half a world unit is a fractional screen pixel at 100% zoom and two whole
    // ones at 400%, where this band is the width of an ordinary hand tremor.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(50.5, 50.5));
    const outcome = await session.finish();

    expect(outcome).toEqual({
      kind: 'committed',
      operation: 'Move',
      rootIds: ['r1'],
      travelled: false,
    });
    expect(s.rec.commits).toEqual([{ label: 'Move' }]);
    // And the write is a WHOLE unit, not half of one: snapping rounds the
    // nudged position onto the pixel grid, so the element the user meant to
    // click has visibly moved.
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 11,
      y: 11,
    });
  });

  it('is NOT a click once the pointer travelled, even back to where it began', async () => {
    // The deferred selection-box click is owed to a press that never MOVED, not
    // to one that happened to write nothing — a drag out and back changes no
    // transform, and must still not re-decide the selection on release.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(90, 90));
    session.sample(at(50, 50));
    const outcome = await session.finish();

    expect(outcome).toEqual({ kind: 'no-change' });
    expect(s.rec.commits).toEqual([]);
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
  });

  it('lands the LAST sample it was given, not an earlier one', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(60, 60));
    session.sample(at(90, 90));
    await session.finish();

    // Grab (50,50) on a node at (10,10); the LAST sample's delta is (40,40).
    // The intermediate (60,60) would have landed it at (20,20).
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
  });

  it('locks the dominant axis while the axis-lock modifier is held', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample({
      pointerWorld: { x: 90, y: 80 },
      modifiers: AXIS_LOCK_MODIFIERS,
    });

    // +40 x dominates +30 y → y collapses to the node's start.
    expect(s.presence.current!.overrides.get('r1')!.transform).toMatchObject({
      x: 50,
      y: 10,
    });
  });

  it('snaps the carried box to a sibling edge', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    // r2 sits at x=200; land r1's left edge at 197 → inside the snap threshold.
    session.sample(at(237, 50));

    expect(s.presence.current!.overrides.get('r1')!.transform!.x).toBe(200);
    expect(s.graph.getNode('r1')!.components.transform.x).toBe(10);
  });

  it('reparents into the frame it dwelled over', async () => {
    vi.useFakeTimers();
    try {
      const s = setup({ withFrame: true, select: ['r1'] });
      const session = startSession(s, 'r1', { x: 50, y: 50 });

      session.sample(at(500, 150));
      vi.advanceTimersByTime(50);
      expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
      expect(s.graph.getNode('r1')!.parentId).toBeNull();

      const outcome = await session.finish();

      expect(outcome).toEqual({
        kind: 'committed',
        operation: 'Move',
        rootIds: ['r1'],
        travelled: true,
      });
      expect(s.graph.getNode('r1')!.parentId).toBe('f1');
      // target world (460,110) → local to f1 at (400,0) = (60,110).
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 60,
        y: 110,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('commits the merged order after an auto-layout reorder', async () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    const session = startSession(s, 'c1', { x: 50, y: 50 });

    session.sample(at(250, 50));
    const previewOrder = s.localScene
      .getEffectiveChildEntries('al')
      .map(({ id }) => id);
    expect(previewOrder).not.toEqual(['c1', 'c2', 'c3']);

    await session.finish();

    expect(s.graph.getChildIds('al')).toEqual(previewOrder);
    expect(s.rec.commits).toEqual([{ label: 'Move' }]);
  });

  // The session used to take a `cause: 'pointer-up' | 'escape'` it never read,
  // and a test here asserted that `'escape'` still committed — an input nothing
  // in production produced. Escape LANDS the visible gesture for real, and it
  // does so by the ordinary release path (`SelectionHandler.onEscape` dispatches
  // `onPointerUp`), which is where the behaviour is pinned: see the Option-drag
  // + Escape case in `SelectionHandler.test.ts`.

  it.each([
    { name: 'pointer cancellation', cause: 'pointer-cancel' as const },
    { name: 'a window blur', cause: 'window-blur' as const },
  ])('cancels on $name without a graph write', ({ cause }) => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(90, 90));
    session.cancel(cause);

    expect(s.rec.commits).toEqual([]);
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
  });

  it('is one-shot: a repeated terminal returns the same promise and commits once', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(90, 90));
    const first = session.finish();
    const second = session.finish();

    expect(second).toBe(first);
    await first;
    // A cancellation arriving after the terminal is ignored.
    session.cancel('pointer-cancel');
    expect(await session.finish()).toEqual({
      kind: 'committed',
      operation: 'Move',
      rootIds: ['r1'],
      travelled: true,
    });
    expect(s.rec.commits).toEqual([{ label: 'Move' }]);
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
  });

  it('ignores samples arriving after the terminal', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(90, 90));
    await session.finish();
    session.sample(at(300, 300));

    expect(s.rec.commits).toEqual([{ label: 'Move' }]);
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
    expect(s.presence.current).toBeNull();
  });

  it('carries every root of a multi-selection by the primary delta', async () => {
    const s = setup({ second: true, select: ['r1', 'r2'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);

    session.sample(at(70, 70));
    const outcome = await session.finish();

    expect(outcome).toEqual({
      kind: 'committed',
      operation: 'Move',
      rootIds: ['r1', 'r2'],
      travelled: true,
    });
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 30,
      y: 30,
    });
    expect(s.graph.getNode('r2')!.components.transform).toMatchObject({
      x: 220,
      y: 30,
    });
  });
});

/**
 * OPTION IS A MODE, NOT AN ARMING. It can go down and come up as often as the
 * user likes inside one press, and what the release writes is whichever of the
 * two modes was VISIBLE when the pointer lifted.
 *
 * Everything below states that as one contract: the two modes measure from the
 * SAME press, so switching between them never moves the thing under the cursor;
 * the copies are prepared ONCE and reused; the document learns nothing until
 * the terminal; and the mode that is visible owns the selection while it is.
 */
const DUPLICATE_KEYS = { ...EMPTY_MODIFIERS, altKey: true };
const DUPLICATE_MODIFIERS = normalizeCanvasModifiers(DUPLICATE_KEYS);
/** PHYSICAL Control — the snap bypass, on every platform. */
const SNAP_BYPASS_MODIFIERS = normalizeCanvasModifiers({
  ...EMPTY_MODIFIERS,
  ctrlKey: true,
});
const DUPLICATE_AND_BYPASS_MODIFIERS = normalizeCanvasModifiers({
  ...EMPTY_MODIFIERS,
  altKey: true,
  ctrlKey: true,
});

type SampledMode = 'Move' | 'Duplicate';

/** One complete reading, in the mode its held keys mean. */
function inMode(mode: SampledMode, x: number, y: number): DragSample {
  return {
    pointerWorld: { x, y },
    modifiers: mode === 'Duplicate' ? DUPLICATE_MODIFIERS : MOVE_MODIFIERS,
  };
}

/** The ids currently projected as duplicate ghosts. */
function ghostIdsOf(s: Setup): string[] {
  return [...s.localScene.ghostIds()];
}

function snapshotGraph(s: Setup): Map<string, unknown> {
  return new Map(
    [...s.graph.getAllNodes()].map(([id, node]) => [id, structuredClone(node)]),
  );
}

describe('CanvasNodeDragSession — Option is a live, bidirectional Duplicate mode', () => {
  /**
   * One pointer position per step. They differ on purpose: a mode switch that
   * re-anchored the gesture would show up as a target that no longer matches
   * the pointer, and a switch at the SAME position could not tell the two apart.
   */
  const POSITIONS = [
    { x: 90, y: 90 },
    { x: 140, y: 140 },
    { x: 90, y: 90 },
    { x: 200, y: 200 },
  ] as const;

  const SEQUENCES = [
    {
      name: 'Move → Duplicate',
      modes: ['Move', 'Duplicate'] as readonly SampledMode[],
      final: 'Duplicate' as const,
    },
    {
      name: 'Duplicate → Move',
      modes: ['Duplicate', 'Move'] as readonly SampledMode[],
      final: 'Move' as const,
    },
    {
      name: 'Move → Duplicate → Move → Duplicate',
      modes: [
        'Move',
        'Duplicate',
        'Move',
        'Duplicate',
      ] as readonly SampledMode[],
      final: 'Duplicate' as const,
    },
  ];

  it.each(SEQUENCES)('$name', async ({ modes, final }) => {
    const s = setup({ second: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    const duplicateFrames: string[][] = [];

    modes.forEach((mode, step) => {
      const point = POSITIONS[step]!;
      session.sample(inMode(mode, point.x, point.y));

      const carried = mode === 'Duplicate' ? ghostIdsOf(s) : ['r1'];
      if (mode === 'Duplicate') {
        expect(carried).toHaveLength(1);
        duplicateFrames.push(carried);
      } else {
        expect(ghostIdsOf(s)).toEqual([]);
      }

      // NO JUMP AND NO LAG. Whichever mode is live, the carried element sits
      // exactly where a plain Move from the SAME press would have put it —
      // grabbed at (50,50) with the element at (10,10), so the target trails
      // the pointer by exactly 40 on each axis, forever.
      expect(
        s.presence.current!.overrides.get(carried[0]!)!.transform,
      ).toMatchObject({ x: point.x - 40, y: point.y - 40 });

      // The document learns nothing until the terminal, in either mode.
      expect(s.graph.getAllNodes().size).toBe(2);
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 10,
        y: 10,
      });
      expect(s.rec.commits).toEqual([]);

      // The mode that is VISIBLE owns the selection while it is.
      expect(s.selectedIds).toEqual(new Set(carried));
    });

    // ONE PREPARATION, REUSED. A second one would mint fresh ids, so identical
    // result ids across two separate Duplicate frames is the observable proof
    // that the forest was prepared once and cached across the toggle.
    for (const frame of duplicateFrames.slice(1)) {
      expect(frame).toEqual(duplicateFrames[0]);
    }

    const landing = POSITIONS[modes.length - 1]!;
    const outcome = await session.finish();

    // ONE history entry, labeled by the mode that was visible at the release.
    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: final,
      travelled: true,
    });
    expect(s.rec.commits).toEqual([{ label: final }]);

    if (final === 'Duplicate') {
      expect(s.graph.getAllNodes().size).toBe(3);
      const copyId = (outcome as { rootIds: readonly string[] }).rootIds[0]!;
      expect([copyId]).toEqual(duplicateFrames[0]);
      expect(s.graph.getNode(copyId)!.components.transform).toMatchObject({
        x: landing.x - 40,
        y: landing.y - 40,
      });
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 10,
        y: 10,
      });
      expect(s.selectedIds).toEqual(new Set([copyId]));
    } else {
      expect(s.graph.getAllNodes().size).toBe(2);
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: landing.x - 40,
        y: landing.y - 40,
      });
      expect(s.selectedIds).toEqual(new Set(['r1']));
    }

    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
  });

  /**
   * THE KEY ON ITS OWN.
   *
   * The `it.each` above moves the pointer at every mode change, deliberately —
   * a switch at one position could not tell a correct rebuild from a
   * re-anchored one. That leaves the other half of the same rule unstated: that
   * the MODE follows the key even when nothing else happens. A user who has
   * dragged to where they want the copy and only then reaches for Option is
   * making exactly that gesture, and a build that sampled only on `pointermove`
   * would leave them holding a Move until they jiggled the mouse.
   *
   * So this one goes through `NodeDragInteraction` rather than the session:
   * the adapter is what subscribes to the window and re-samples `pointerWorld`
   * unchanged, and the claim is about that subscription existing. Every
   * assertion is pinned to the SAME pointer position the drag was already at,
   * which is what makes "no jump" mean something here.
   */
  it('flips mode from the key alone, with no pointer movement and no jump', async () => {
    const s = setup({ select: ['r1'] });
    // Grab r1 (at 10,10) at (50,50) — the carried element trails by 40 forever.
    press(s.drag, 'r1', 50, 50);
    // One move, well past the threshold. This is the LAST pointer event the
    // gesture sees; everything below is keyboard only.
    s.drag.onPointerMove(pmove(140, 140), { x: 140, y: 140 }, s.canvasRect);

    expect(ghostIdsOf(s)).toEqual([]);
    expect(s.presence.current!.overrides.get('r1')!.transform).toMatchObject({
      x: 100,
      y: 100,
    });

    // Option DOWN — no pointermove accompanies it.
    s.fireKeydown({
      key: 'Alt',
      altKey: true,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    });

    const copyId = ghostIdsOf(s)[0];
    expect(copyId).toBeDefined();
    expect(ghostIdsOf(s)).toHaveLength(1);
    // The copy is carried at the position the pointer was ALREADY at.
    expect(s.presence.current!.overrides.get(copyId!)!.transform).toMatchObject(
      {
        x: 100,
        y: 100,
      },
    );
    expect(s.selectedIds).toEqual(new Set([copyId]));
    // Still nothing in the document, and the source has not moved.
    expect(s.graph.getAllNodes().size).toBe(1);
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });

    // Option UP — again with no pointermove. Note `altKey` is already false on
    // a keyUP, which is why the adapter keys on the physical KEY.
    s.fireKeyup({
      key: 'Alt',
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    });

    expect(ghostIdsOf(s)).toEqual([]);
    // The ORIGINAL is back, at that same position — no jump either way.
    expect(s.presence.current!.overrides.get('r1')!.transform).toMatchObject({
      x: 100,
      y: 100,
    });
    expect(s.selectedIds).toEqual(new Set(['r1']));

    // Re-press, then release the pointer: the last visible mode is what lands.
    s.fireKeydown({
      key: 'Alt',
      altKey: true,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    const secondCopyId = ghostIdsOf(s)[0]!;
    // ONE preparation, reused across both presses — a second would mint a
    // fresh id.
    expect(secondCopyId).toBe(copyId);

    await s.drag.finish(pup());

    expect(s.rec.commits).toEqual([{ label: 'Duplicate' }]);
    expect(s.graph.getAllNodes().size).toBe(2);
    expect(s.graph.getNode(copyId!)!.components.transform).toMatchObject({
      x: 100,
      y: 100,
    });
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
  });

  it('does not duplicate until the pointer has crossed the drag threshold', async () => {
    // An Option CLICK leaves no copy. The threshold is what tells a press apart
    // from a drag, and the mode cannot appear before the gesture is one.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 50.5, 50.5));

    expect(ghostIdsOf(s)).toEqual([]);
    expect(s.selectedIds).toEqual(new Set(['r1']));

    const outcome = await session.finish();

    expect(outcome).toMatchObject({ kind: 'committed', operation: 'Move' });
    expect(s.graph.getAllNodes().size).toBe(1);
  });

  it('a plain Move never writes the selection', () => {
    // The plan is the authority for what is selected in BOTH modes, which is
    // only worth having if the mode that changes nothing writes nothing.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(90, 90));
    session.sample(at(140, 140));

    expect(s.state.select).not.toHaveBeenCalled();
  });

  it('writes the selection once per MODE CHANGE, not once per sample', () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Move', 90, 90));
    session.sample(inMode('Duplicate', 100, 100));
    session.sample(inMode('Duplicate', 110, 110));
    session.sample(inMode('Move', 120, 120));

    expect(vi.mocked(s.state.select).mock.calls).toHaveLength(2);
  });

  it('keeps snapping active while Option is held', () => {
    // THE HEADLINE. Option turns a Move into a Duplicate and does nothing else:
    // the copy runs through the very same `DragSnapHelper` the source would.
    const s = setup({ second: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    // r2 sits at x=200; land the copy's left edge at 197 → inside the threshold.
    session.sample(inMode('Duplicate', 237, 50));

    const copyId = ghostIdsOf(s)[0]!;
    expect(s.presence.current!.overrides.get(copyId)!.transform!.x).toBe(200);
    expect(s.graph.getNode('r1')!.components.transform.x).toBe(10);
  });

  it('snaps the copy to its OWN SOURCE', () => {
    // THE WHOLE POINT OF THE MODE. A copy is carried away from an original
    // that stays exactly where it was, so the original is the first thing a
    // designer lines it up against — "Option-drag a card, then butt the copy
    // against it" is how a row gets built. The source is an anchor (its
    // siblings are the other candidates) but it is NOT excluded: nothing is,
    // because what is carried is a ghost the committed graph cannot name.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    // r1 spans x 10…110. Grabbed at 50, so the pointer leads its left edge by
    // 40: land that edge at 107 → 3 inside the threshold of r1's right edge.
    session.sample(inMode('Duplicate', 147, 50));

    const copyId = ghostIdsOf(s)[0]!;
    expect(s.presence.current!.overrides.get(copyId)!.transform!.x).toBe(110);
    // …and the source has not moved to meet it.
    expect(s.graph.getNode('r1')!.components.transform.x).toBe(10);
  });

  it('does NOT snap a Move to the node it is moving', () => {
    // The dual, and the reason the two roles have to stay separate: for a Move
    // the carried element IS the anchor, so it must go on excluding itself or
    // the drag would stick to the position it started from.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(147, 50));

    expect(s.presence.current!.overrides.get('r1')!.transform!.x).toBe(107);
  });

  it.each([
    { name: 'a Move', modifiers: SNAP_BYPASS_MODIFIERS, duplicating: false },
    {
      name: 'a Duplicate',
      modifiers: DUPLICATE_AND_BYPASS_MODIFIERS,
      duplicating: true,
    },
  ])(
    'physical Control bypasses the snap during $name',
    ({ modifiers, duplicating }) => {
      const s = setup({ second: true, select: ['r1'] });
      const session = startSession(s, 'r1', { x: 50, y: 50 });

      session.sample({ pointerWorld: { x: 237, y: 50 }, modifiers });

      const carried = duplicating ? ghostIdsOf(s)[0]! : 'r1';
      expect(s.presence.current!.overrides.get(carried)!.transform!.x).toBe(
        197,
      );
    },
  );

  it('carries every root of a multi-selection as its own copy', async () => {
    const s = setup({ second: true, select: ['r1', 'r2'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);

    session.sample(inMode('Duplicate', 90, 90));
    expect(ghostIdsOf(s)).toHaveLength(2);

    const outcome = await session.finish();

    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: 'Duplicate',
    });
    expect(s.graph.getAllNodes().size).toBe(4);
    const [first, second] = (outcome as { rootIds: readonly string[] }).rootIds;
    // The pointer travelled (+40,+40) from a grab at (50,50), which would put
    // the copies at 50 and 240 — and then the snap moves BOTH by the same +5,
    // because a Duplicate now sees its own sources: the carried box spans
    // 50…340, whose centre at 195 sits 5 from r2's left edge at 200. The pair
    // stays exactly 190 apart, which is the source pair's own spacing, so each
    // root is still carried as its own copy — one correction, applied once to
    // the selection, is what snapping has always done to a multi-drag.
    expect(s.graph.getNode(first!)!.components.transform).toMatchObject({
      x: 55,
      y: 50,
    });
    expect(s.graph.getNode(second!)!.components.transform).toMatchObject({
      x: 245,
      y: 50,
    });
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(s.graph.getNode('r2')!.components.transform).toMatchObject({
      x: 200,
      y: 10,
    });
  });

  it('reparents the copy into the frame it dwelled over and leaves the source alone', async () => {
    vi.useFakeTimers();
    try {
      const s = setup({ withFrame: true, select: ['r1'] });
      const session = startSession(s, 'r1', { x: 50, y: 50 });

      session.sample(inMode('Duplicate', 500, 150));
      vi.advanceTimersByTime(50);

      const copyId = ghostIdsOf(s)[0]!;
      expect(s.localScene.getEffectiveParentId(copyId)).toBe('f1');
      expect(s.graph.getNode('r1')!.parentId).toBeNull();

      const outcome = await session.finish();

      expect(outcome).toMatchObject({
        kind: 'committed',
        operation: 'Duplicate',
      });
      // target world (460,110) → local to f1 at (400,0) = (60,110).
      expect(s.graph.getNode(copyId)!.parentId).toBe('f1');
      expect(s.graph.getNode(copyId)!.components.transform).toMatchObject({
        x: 60,
        y: 110,
      });
      // The source is not the thing being carried, so nothing about it moved.
      expect(s.graph.getNode('r1')!.parentId).toBeNull();
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 10,
        y: 10,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { name: 'a Move', mode: 'Move' as const },
    { name: 'a Duplicate', mode: 'Duplicate' as const },
  ])(
    'does not offer $name a container the element may not enter',
    ({ mode }) => {
      // A section may only live inside another section. Before Task 6 the copy's
      // id was not in the graph, so `findDropTargetContainer` had no child to run
      // `canAcceptChild` against and offered the frame anyway.
      vi.useFakeTimers();
      try {
        const s = setup({
          withFrame: true,
          nodeType: 'section',
          select: ['r1'],
        });
        const session = startSession(s, 'r1', { x: 50, y: 50 });

        session.sample(inMode(mode, 500, 150));
        vi.advanceTimersByTime(50);

        const carried = mode === 'Duplicate' ? ghostIdsOf(s)[0]! : 'r1';
        expect(s.localScene.getEffectiveParentId(carried)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

/**
 * WHAT a copy is, and WHERE it may land — asked through the gesture.
 *
 * Both facts are decided by `prepareDuplicateForest` and by `canAcceptChild`,
 * and both are thoroughly covered where they are decided. What these two cases
 * add is that the DRAG actually asks: a gesture that quietly deep-cloned, or
 * quietly wrote a parent link nobody checked, would leave every engine test
 * green.
 */
describe('CanvasNodeDragSession — Duplicate semantics and placement legality', () => {
  it('Option-drags a direct variant out as an INSTANCE of that exact set and variant', async () => {
    const s = setup({ componentSet: true, select: ['v1'] });
    const session = startSession(s, 'v1', { x: 150, y: 100 });

    session.sample(inMode('Duplicate', 400, 300));
    const outcome = await session.finish();

    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: 'Duplicate',
    });
    expect(s.rec.commits).toEqual([{ label: 'Duplicate' }]);

    const copyId = (outcome as { rootIds: readonly string[] }).rootIds[0]!;
    const copy = s.graph.getNode(copyId)!;

    // THE HEADLINE. An instance pointing at the exact set and variant.
    expect(copy.components.instance).toMatchObject({
      componentSetId: 'cs',
      variantId: 'v1',
    });
    // NOT a second main component: no variant marker, so nothing downstream
    // can mistake the copy for something instances may point at.
    expect(copy.components.componentVariant).toBeUndefined();
    expect(copy.components.componentSet).toBeUndefined();
    // NOT a deep clone: the variant's child was not copied. An instance
    // RENDERS the component's content; it does not own a structural copy.
    expect(s.graph.getChildIds(copyId)).toEqual([]);
    // It lands as a SIBLING of the set, never inside it.
    expect(copy.parentId).toBeNull();
    expect(s.graph.getChildIds('cs')).toEqual(['v1']);

    // The source variant is untouched, still in its set, still a variant.
    const variant = s.graph.getNode('v1')!;
    expect(variant.parentId).toBe('cs');
    expect(variant.components.componentVariant).toBeDefined();
    expect(variant.components.transform).toMatchObject({ x: 10, y: 20 });
    expect(s.graph.getChildIds('v1')).toEqual(['v1child']);
  });

  /**
   * A NORMAL INSTANCE NEVER GAINS A DUPLICATED CHILD — twice over, because two
   * different things stop it and only one of them is the guard.
   *
   * Figma prohibits adding a layer to a normal instance, and Crystal states
   * that as `COMPONENT_CONFIG.instance.acceptsChildren === 'none'`. But
   * `canAcceptChild` is ADVISORY: `SceneGraph.addNode` writes whatever parent
   * link it is handed and checks nothing, so "the rule exists" and "the gesture
   * obeys it" are two claims and only the first is covered by the engine.
   *
   * Both cases below drag a source that ALREADY sits under an `instance`. That
   * document is constructible for the same reason the guard is needed — nothing
   * below the caller refuses the parent link — and it is the sharpest way to
   * aim a duplicate at a destination that must be refused, because a copy
   * defaults to its source's own parent.
   */
  it('lands a copy beside a read-only instance rather than inside it', async () => {
    const s = setup({ insideInstance: true, select: ['r1'] });
    // The whole gesture stays INSIDE the instance's 300×300 box, so nothing
    // but the rule can be what keeps the copy out of it.
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 90, 90));
    const outcome = await session.finish();

    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: 'Duplicate',
    });
    const copyId = (outcome as { rootIds: readonly string[] }).rootIds[0]!;

    // THE POINT. The instance's children are exactly what they were — the copy
    // is not one of them.
    expect(s.graph.getChildIds('inst')).toEqual(['r1', 'r2']);
    // It went to the nearest destination that WILL accept it. The dwell
    // machinery's `findDropTargetContainer` runs `canAcceptChild` too, so the
    // instance is never offered as a drop target in the first place and the
    // gesture falls out to the page root.
    expect(s.graph.getNode(copyId)!.parentId).toBeNull();
    expect(s.graph.getRootIds()).toEqual(['inst', copyId]);
  });

  /**
   * …and the terminal guard itself, which the ordinary path above never
   * reaches.
   *
   * Only the PRIMARY root's destination comes from the dwell machinery. Every
   * OTHER carried root lands under the parent the forest measured — its
   * source's own parent — with no drop-target resolution in front of it. So a
   * MULTI-root Option-drag out of that same instance aims a copy straight at a
   * parent that refuses it, and `preflight`'s `canAcceptChildInGraph` is the
   * only thing left. It must refuse the WHOLE gesture: a duplicate is
   * all-or-nothing, so the legal root does not land while the illegal one is
   * dropped.
   */
  it('refuses the whole multi-root Duplicate when one copy would land inside a read-only instance', async () => {
    const s = setup({ insideInstance: true, select: ['r1', 'r2'] });
    const before = snapshotGraph(s);
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);

    session.sample(inMode('Duplicate', 90, 90));
    // The PREVIEW is allowed — a ghost is not a document node, and the user is
    // entitled to see what they are asking for before it is refused.
    expect(ghostIdsOf(s)).toHaveLength(2);

    const outcome = await session.finish();

    expect(outcome).toMatchObject({
      kind: 'failed',
      reason: 'illegal-destination',
    });
    // Nothing written, nothing labeled, nothing half-done.
    expect(s.rec.commits).toEqual([]);
    expect(snapshotGraph(s)).toEqual(before);
    expect(s.graph.getChildIds('inst')).toEqual(['r1', 'r2']);
    // The overlay is released either way — a refused gesture leaves no ghost.
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
  });
});

describe('CanvasNodeDragSession — a Duplicate that never lands', () => {
  const CAUSES = [
    'pointer-cancel',
    'lost-capture',
    'window-blur',
    'page-hidden',
    'context-changed',
    'reset',
    'destroy',
  ] as const;

  it.each(CAUSES.map((cause) => ({ cause })))(
    '$cause leaves the document, the overlay, presence and the selection as they were',
    ({ cause }) => {
      const s = setup({ second: true, select: ['r1'] });
      const before = snapshotGraph(s);
      const session = startSession(s, 'r1', { x: 50, y: 50 });

      session.sample(inMode('Duplicate', 90, 90));
      expect(ghostIdsOf(s)).toHaveLength(1);

      session.cancel(cause);

      expect(snapshotGraph(s)).toEqual(before);
      expect(s.localScene.isEmpty()).toBe(true);
      expect(s.presence.current).toBeNull();
      expect(s.selectedIds).toEqual(new Set(['r1']));
      expect(s.rec.commits).toEqual([]);
    },
  );

  it('disposing the interaction abandons a live Duplicate', () => {
    const s = setup({ select: ['r1'] });
    const before = snapshotGraph(s);

    press(s.drag, 'r1', 50, 50, { altKey: true });
    s.drag.onPointerMove(
      pmove(90, 90, { altKey: true }),
      { x: 90, y: 90 },
      s.canvasRect,
    );
    expect(ghostIdsOf(s)).toHaveLength(1);

    s.drag.destroy();

    expect(snapshotGraph(s)).toEqual(before);
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
    expect(s.selectedIds).toEqual(new Set(['r1']));
    expect(s.rec.commits).toEqual([]);
  });

  it('fails rather than materializing when a source disappeared under the preview', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 90, 90));
    s.graph.removeNode('r1');

    const outcome = await session.finish();

    expect(outcome).toEqual({ kind: 'failed', reason: 'missing-source' });
    expect(s.rec.commits).toEqual([]);
    expect(s.graph.getAllNodes().size).toBe(1);
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
    // The copies are gone, so the selection returns to whatever survived.
    expect(s.selectedIds).toEqual(new Set());
  });

  it('fails rather than committing into a page the gesture did not start on', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const before = snapshotGraph(s);
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 90, 90));
    s.state.getActivePageId = () => 'page-2';

    const outcome = await session.finish();

    expect(outcome).toEqual({ kind: 'failed', reason: 'page-changed' });
    expect(s.rec.commits).toEqual([]);
    expect(snapshotGraph(s)).toEqual(before);
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
    expect(s.selectedIds).toEqual(new Set(['r1']));
  });

  it('fails rather than committing into a document the gesture did not start on', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const before = snapshotGraph(s);
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 90, 90));
    const elsewhere = createStandaloneSceneGraph();
    s.state.getGraph = () => elsewhere;

    const outcome = await session.finish();

    expect(outcome).toEqual({ kind: 'failed', reason: 'graph-changed' });
    expect(s.rec.commits).toEqual([]);
    expect(snapshotGraph(s)).toEqual(before);
    expect(elsewhere.getAllNodes().size).toBe(0);
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.presence.current).toBeNull();
    // The copies are gone, so the sources are what is selected — read out of
    // the document the gesture STARTED on, which is the one the user is still
    // looking at whatever `getGraph` now answers.
    expect(s.selectedIds).toEqual(new Set(['r1']));
  });

  it('ignores an Option release that arrives after the terminal has started', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 90, 90));
    const copyId = ghostIdsOf(s)[0]!;

    // The terminal freezes the mode synchronously, before its first await.
    const terminal = session.finish();
    session.sample(inMode('Move', 90, 90));
    const outcome = await terminal;

    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: 'Duplicate',
    });
    expect(s.rec.commits).toEqual([{ label: 'Duplicate' }]);
    expect(s.graph.getNode(copyId)!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
    expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
  });
});
