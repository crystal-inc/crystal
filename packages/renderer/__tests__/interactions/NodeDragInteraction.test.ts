import { createStagingHarness } from '../core/arrivalStaging/_stagingHarness';
import { canvasStateFixture } from '../_canvasStateFixture';
import * as InsertionQueries from '../../src/render-core/chrome/AutoLayoutInsertionPreview';
import * as WireAutoLayout from '../../src/render-core/delta/projectWireAutoLayout';
/**
 * NodeDragInteraction: OVERLAY model (read-only-core compatible).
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
import { createNode } from '@repo/engine/nodes';
import {
  WorldTransformCache,
  getWorldTransform,
  getNodeRotatedVisualBounds,
  SpatialIndex,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
} from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { EMPTY_MODIFIERS, normalizeCanvasModifiers } from '@repo/shared';
import { getPreparedTranslationReadout } from '../../src/core/PreparedTranslationReadout';
import { RemoteSceneProjection } from '../../src/core/RemoteSceneProjection';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { oracle as translationPositionOracle } from './_translationReadoutFixtures';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { fitsAutoLayoutDrop } from '../../src/interactions/gestures/NodeDragInteraction/DragTargetFit';
import { NodeDragInteraction } from '../../src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction';
import { DUPLICATE_CURSOR } from '../../src/interactions/cursors';
import { ChromeProducer } from '../../src/render-core/chrome/ChromeProducer';
import { SnapGuideStore } from '../../src/render-core/chrome/SnapGuideStore';
import { ContainerLabelPreparation } from '../../src/render-core/chrome/ContainerLabelPreparation';
import { readAutoLayoutInsertion } from '../../src/render-core/chrome/AutoLayoutInsertionPreview';
import { collectAutoLayoutCanvasChrome } from '../../src/render-core/chrome/collectAutoLayoutCanvasChrome';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import {
  applyDeltaV2ToPool,
  DecodedPoolV2,
} from '../render-core/delta/_deltaDecodeV2';
import {
  startCanvasNodeDrag,
  type CanvasNodeDragSession,
  type DragSample,
} from '../../src/interactions/gestures/NodeDragInteraction/CanvasNodeDragSession';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import {
  SceneGeometrySystem,
  materializeSceneGeometry,
} from '../../src/systems/SceneGeometryProjection';
import { drawnSceneRead } from '../../src/interactions/helpers/drawnSceneRead';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';
import {
  beginInteractionOps,
  drainInteractionOps,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';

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
      selectionColor: 0x0d99ffff,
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
      fn(graph, createTestSceneGraphsByPage(graph, 'page-1'));
      return Promise.resolve();
    },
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
    createInstance: vi.fn(() => null),
    subscribe: () => noop,
  });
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
  snapGuides: SnapGuideStore;
  graph: SceneGraph;
  localScene: LocalScene;
  drag: NodeDragInteraction;
  ctx: SharedEngineContext;
  state: CanvasStateProvider;
  presence: PresenceRecorder;
  selectedIds: Set<string>;
  rec: Recording;
  canvasRect: DOMRect;
  cursorManager: {
    setTemporary: ReturnType<typeof vi.fn>;
    resetTemporary: ReturnType<typeof vi.fn>;
  };
  /**
   * Deliver a real modifier keydown/keyup to whatever the gesture subscribed,
   * so a test can change the mode by the key alone, without a pointer move.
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
    nodeType?: 'rect' | 'text' | 'section' | 'frame';
    select: string[];
  } = { select: ['r1'] },
  graph = createStandaloneSceneGraph(),
): Setup {
  if (opts.componentSet) {
    // A ComponentSet `cs` at the page root holding one variant `v1`, at a
    // non-zero origin so a copy left in the set's local space lands visibly wrong.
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
    // One child INSIDE the variant, so a deep clone differs observably from an instance.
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
    // A read-only `instance` with a concrete child: constructible because
    // `SceneGraph.addNode` checks no placement rule.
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
  const snapGuides = new SnapGuideStore();
  const cursorManager = {
    setTemporary: vi.fn(),
    resetTemporary: vi.fn(),
  };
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
        ? snapGuides
        : name === 'cursorManager'
          ? cursorManager
          : undefined,
    requestRender: vi.fn(),
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    localScene,
    lodFlags: {},
  } as unknown as SharedEngineContext;

  snapGuides.init(ctx);
  const drag = new NodeDragInteraction(ctx);
  return {
    graph,
    snapGuides,
    localScene,
    drag,
    ctx,
    state,
    presence,
    selectedIds,
    rec,
    canvasRect: RECT,
    cursorManager,
    context: ctx,
    fireKeydown: (e) => {
      for (const cb of keydownCbs) cb(e as KeyboardEvent);
    },
    fireKeyup: (e) => {
      for (const cb of keyupCbs) cb(e as KeyboardEvent);
    },
  };
}

/**
 * Arm the gesture with the origin `SelectionHandler` would resolve. `rootIds`
 * defaults to the primary alone; a multi-selection drag names the whole set.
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

describe('NodeDragInteraction: translation via presence', () => {
  it('refuses a locked grabbed node and a different locked selection member', () => {
    const { drag, graph, presence, rec, canvasRect, selectedIds, context } =
      setup();
    const rejected = () => {
      expect(press(drag, 'r1', 50, 50, { rootIds: [...selectedIds] })).toBe(
        false,
      );
      drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
      expect(presence.current).toBeNull();
      expect(rec.commits).toEqual([]);
      expect(graph.getNode('r1')!.components.transform).toMatchObject({
        x: 10,
        y: 10,
      });
    };
    try {
      graph.updateComponent('r1', 'appearance', { locked: true });
      expect(graph.getNode('r1')!.components.appearance.locked).toBe(true);
      rejected();

      graph.updateComponent('r1', 'appearance', { locked: false });
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 200, y: 10, width: 100, height: 100, rotation: 0 },
          appearance: { locked: true },
        }),
        id: 'r2',
      });
      selectedIds.add('r2');
      reconcileSpatialIndex(graph, context.spatialIndex, new Set(['__all__']));
      expect(graph.getNode('r1')!.components.appearance.locked).toBe(false);
      expect(graph.getNode('r2')!.components.appearance.locked).toBe(true);
      rejected();
    } finally {
      drag.destroy();
      graph.destroy();
    }
  });

  it('refuses a layer selected from the Layers panel inside a locked frame', () => {
    const { drag, graph, presence, rec, canvasRect } = setup();
    try {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        }),
        id: 'lf',
      });
      graph.moveNode('r1', 'lf');
      graph.updateComponent('lf', 'appearance', { locked: true });
      expect(graph.getNode('r1')!.components.appearance.locked).toBe(false);

      expect(press(drag, 'r1', 50, 50)).toBe(false);
      drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
      expect(presence.current).toBeNull();
      expect(rec.commits).toEqual([]);
    } finally {
      drag.destroy();
      graph.destroy();
    }
  });

  it('keeps selection chrome through a click that moves and writes nothing', async () => {
    const { drag, context, graph, presence, rec, canvasRect } = setup({
      select: ['r1'],
    });
    const producer = new ChromeProducer(context);
    const assertVisible = () => {
      const chrome = producer.build();
      expect(chrome.selection).toHaveLength(1);
      expect(chrome.selection[0]).toMatchObject({ showHandles: true });
    };

    assertVisible();
    press(drag, 'r1', 50, 50);
    assertVisible();
    drag.onPointerMove(pmove(53, 51), { x: 53, y: 51 }, canvasRect);
    assertVisible();
    const committedTransform = () => graph.getNode('r1')!.components.transform;
    expect(
      presence.current?.overrides.get('r1')?.transform ?? committedTransform(),
    ).toMatchObject({ x: 10, y: 10 });
    expect(await drag.finish(pup())).toEqual({ kind: 'click' });
    expect(rec.commits).toHaveLength(0);
    expect(committedTransform()).toMatchObject({ x: 10, y: 10 });
    assertVisible();

    press(drag, 'r1', 50, 50);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    expect(producer.build().selection).toEqual([]);
    drag.onPointerMove(pmove(50, 50), { x: 50, y: 50 }, canvasRect);
    expect(producer.build().selection).toEqual([]);
    await drag.onPointerUp(pcancel());
    assertVisible();

    press(drag, 'r1', 50, 50);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    expect(producer.build().selection).toEqual([]);
    await drag.finish(pup());
    assertVisible();
    producer.dispose();
  });

  it('multi-select drag writes one override per node (each local to its parent)', () => {
    const { drag, presence, graph, canvasRect } = setup({
      second: true,
      select: ['r1', 'r2'],
    });

    press(drag, 'r1', 50, 50, { rootIds: ['r1', 'r2'] });
    drag.onPointerMove(pmove(70, 70), { x: 70, y: 70 }, canvasRect);

    const ov = presence.current!.overrides;
    // r1: start (10,10) + delta (20,20) = (30,30) local (root parent).
    expect(ov.get('r1')!.transform).toMatchObject({ x: 30, y: 30 });
    // r2: start (200,10) + delta (20,20) = (220,30).
    expect(ov.get('r2')!.transform).toMatchObject({ x: 220, y: 30 });
    expect(graph.getNode('r2')!.components.transform.x).toBe(200);
  });
});

describe('NodeDragInteraction: equal-gap marks', () => {
  const marks = (s: Setup) =>
    s.snapGuides
      .getEqualSpacing()
      .map(({ targetId, distance }) => [targetId, distance]);

  const writtenX = (s: Setup) =>
    s.presence.current!.overrides.get('r1')!.transform!.x;

  it.each([
    { turned: false, right: 200, centred: 0 },
    // 60 × 100 turned 90° about its centre (230, 60): drawn from x = 180.
    { turned: true, right: 180, centred: -10 },
  ])(
    'snaps a layer near the middle to equal gaps and marks both, by drawn boxes (turned neighbour=$turned)',
    ({ turned, right, centred }) => {
      const s = setup({ second: true, select: ['r1'] });
      s.graph.addNode({
        ...createNode('rect', {
          transform: { x: -200, y: 10, width: 100, height: 100, rotation: 0 },
        }),
        id: 'left',
      });
      if (turned)
        s.graph.updateComponent('r2', 'transform', { width: 60, rotation: 90 });
      const drag = startSession(s, 'r1', { x: 50, y: 50 });
      try {
        // r1 starts at x = 10; the pointer carries it by the same amount.
        // Out of snapping reach, it stays where the pointer puts it, unmarked.
        drag.sample(at(40 + centred + 30, 50));
        expect(writtenX(s)).toBe(centred + 30);
        expect(marks(s)).toEqual([]);
        // Within reach, it lands centred, and both gaps are marked.
        drag.sample(at(40 + centred + 3, 50));
        expect(writtenX(s)).toBe(centred);
        const gap = right - (centred + 100);
        expect(marks(s)).toEqual([
          ['left', gap],
          ['r2', gap],
        ]);
        // Snapping bypassed, nothing is centred or marked.
        drag.sample({
          ...at(40 + centred + 3, 50),
          modifiers: { ...MOVE_MODIFIERS, snapBypass: true },
        });
        expect(writtenX(s)).toBe(centred + 3);
        expect(marks(s)).toEqual([]);
      } finally {
        drag.cancel('pointer-cancel');
      }
      expect(marks(s)).toEqual([]);
    },
  );

  it('marks gaps a whole-pixel write leaves one pixel apart', () => {
    const s = setup({ second: true, select: ['r1'] });
    s.graph.addNode({
      ...createNode('rect', {
        transform: { x: -200, y: 10, width: 100, height: 100, rotation: 0 },
      }),
      id: 'left',
    });
    // Between -100 and 201, a 100-wide layer is centred at x = 0.5.
    s.graph.updateComponent('r2', 'transform', { x: 201 });
    const drag = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      drag.sample(at(42, 50));
      const x = writtenX(s);
      expect(Number.isInteger(x)).toBe(true);
      expect(Math.abs(x - 0.5)).toBe(0.5);
      expect(marks(s)).toEqual([
        ['left', x + 100],
        ['r2', 201 - (x + 100)],
      ]);
    } finally {
      drag.cancel('pointer-cancel');
    }
  });

  it.each(['flow', 'absolute'] as const)(
    'marks equal insets only for a freely positioned Auto Layout child (participation=%s)',
    (participation) => {
      const s = setup({ autoLayout: true, select: ['c1'] });
      if (participation === 'absolute') {
        s.graph.updateComponent('c1', 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          participation,
        });
      }
      const drag = startSession(s, 'c1', { x: 50, y: 50 });
      try {
        // Centred in the 200-tall frame: 50 above, 50 below.
        drag.sample(at(50, 100));
        expect(marks(s)).toEqual(
          participation === 'absolute'
            ? [
                ['al', 50],
                ['al', 50],
              ]
            : [],
        );
      } finally {
        drag.cancel('pointer-cancel');
      }
    },
  );
});

describe('NodeDragInteraction: drop-aware snap guides', () => {
  it('uses the shrunken Hug frame for snap on departure and later samples', () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.removeNode('c3');
    const layout = s.graph.getNode('al')!.components.children!.flexLayout!;
    s.graph.updateComponent('al', 'children', {
      flexLayout: {
        ...layout,
        sizing: { horizontal: 'hug', vertical: 'hug' },
        padding: { ...layout.padding, right: 17 },
      },
    });
    materializeSceneGeometry(s.graph, ['c1', 'c2', 'al']);
    expect(s.graph.getNode('al')?.components.transform.width).toBe(227);
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    const xGuides = () =>
      s.snapGuides.getGuides().filter(({ axis }) => axis === 'x');
    const dragX = () => s.presence.current?.overrides.get('c1')?.transform?.x;

    for (const x of [276, 278, 280]) {
      drag.sample(at(x, 160));
      expect(s.localScene.getEffectiveParentId('c1')).toBeNull();
      expect(xGuides()).toEqual([]);
      expect(dragX()).toBe(x - 50);
    }

    drag.sample(at(166, 165));
    expect(dragX()).toBe(117);
    expect(xGuides()).toEqual([
      expect.objectContaining({ sourceId: 'al', value: 117 }),
    ]);
    const remote = s.localScene.forOwner(Symbol('remote resize'));
    remote.overrideNode('c2', { transform: { width: 130 } });
    drag.sample(at(196, 165));
    expect(dragX()).toBe(147);
    expect(xGuides()).toEqual([
      expect.objectContaining({ sourceId: 'al', value: 147 }),
    ]);
    remote.clear();
    drag.sample(at(166, 165));
    expect(dragX()).toBe(117);
    expect(xGuides()).toEqual([
      expect.objectContaining({ sourceId: 'al', value: 117 }),
    ]);
    s.graph.batchUpdate(() => {
      s.graph.updateComponent('c1', 'transform', { width: 70 });
      s.graph.updateComponent('c2', 'transform', { width: 130 });
    });
    expect(s.graph.getNode('al')?.components.transform.width).toBe(227);
    s.snapGuides.update();
    expect(xGuides()).toEqual([]);
    drag.cancel('pointer-cancel');
  });

  it('drops the old sibling snap point when a fixed Auto Layout reflows', () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.removeNode('c3');
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    drag.sample(at(159, 250));
    expect(s.localScene.getEffectiveParentId('c1')).toBeNull();
    expect(s.snapGuides.getGuides()).not.toContainEqual(
      expect.objectContaining({ sourceId: 'c2' }),
    );
    expect(s.presence.current?.overrides.get('c1')?.transform?.x).toBe(109);
    drag.cancel('pointer-cancel');
  });

  it.each(['flow', 'absolute'] as const)(
    'publishes guides only for a freely positioned Auto Layout child (participation=%s)',
    (participation) => {
      const s = setup({ autoLayout: true, select: ['c1'] });
      if (participation === 'absolute') {
        s.graph.updateComponent('c1', 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          participation,
        });
      }
      const drag = startSession(s, 'c1', { x: 50, y: 50 });
      drag.sample(at(68, 50));
      expect(s.snapGuides.getGuides().length > 0).toBe(
        participation === 'absolute',
      );
      expect(readAutoLayoutInsertion(s.context)).toBeNull();
      drag.cancel('pointer-cancel');
      expect(s.snapGuides.getGuides()).toEqual([]);
    },
  );

  it('switches from snap guides to a slot marker when entering Auto Layout', async () => {
    const s = setup({ autoLayout: true, select: ['external'] });
    s.graph.addNode({
      ...createNode('rect', {
        transform: { x: 500, y: 0, width: 40, height: 40 },
      }),
      id: 'external',
    });
    const drag = startSession(s, 'external', { x: 520, y: 20 });
    drag.sample(at(470, 20));
    expect(s.snapGuides.getGuides().length).toBeGreaterThan(0);
    drag.sample(at(130, 20));
    expect(readAutoLayoutInsertion(s.context)?.parentId).toBe('al');
    expect(s.snapGuides.getGuides()).toEqual([]);
    expect((await drag.finish()).kind).toBe('committed');
    expect(s.graph.getNode('external')?.parentId).toBe('al');
  });

  it.each([
    { rotation: 0, skew: 0, showsGuides: true },
    { rotation: 0, skew: 25, showsGuides: false },
    { rotation: 30, skew: 0, showsGuides: false },
  ])(
    'shows guides only if a pending ordinary drop preserves its axes (rotation=$rotation, skew=$skew)',
    async ({ rotation, skew, showsGuides }) => {
      const s = setup({ withFrame: true, select: ['r1'] });
      s.graph.updateComponent('f1', 'transform', { rotation, skew });
      const drag = startSession(s, 'r1', { x: 50, y: 50 });
      drag.sample(at(540, 140));
      expect(s.localScene.getEffectiveParentId('r1')).toBeNull();
      expect(s.snapGuides.getGuides().length > 0).toBe(showsGuides);
      if (!showsGuides) expect(s.snapGuides.getEqualSpacing()).toEqual([]);
      expect((await drag.finish()).kind).toBe('committed');
      expect(s.graph.getNode('r1')?.parentId).toBe('f1');
    },
  );

  it('hides guides when a lifted child drops back onto the page without its inherited skew', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.updateComponent('f1', 'transform', { skew: 25 });
    s.graph.moveNode('r1', 'f1');
    const start = mapAffinePoint(nodeWorldAffine(s.graph, 'r1'), {
      x: 50,
      y: 50,
    });
    const drag = startSession(s, 'r1', start);

    drag.sample(at(1010, 150));
    const previewParent = s.localScene.getEffectiveParentId('r1');
    expect(previewParent).toBeTruthy();
    expect(previewParent).not.toBe('f1');
    expect(s.snapGuides.getGuides()).toEqual([]);
    expect((await drag.finish()).kind).toBe('committed');
    expect(s.graph.getNode('r1')?.parentId).toBeNull();
  });
});

describe('NodeDragInteraction: Auto Layout structural drag', () => {
  it('crosses 40% using physical travel even when a hidden snap would reorder early', () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 45, y: 140, width: 22, height: 20 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          },
        }),
        id: 'absolute',
      },
      'al',
    );
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    drag.sample(at(92, 50));
    expect(s.localScene.getEffectiveChildIds('al').slice(0, 3)).toEqual([
      'c1',
      'c2',
      'c3',
    ]);
    drag.sample(at(94, 50));
    expect(s.localScene.getEffectiveChildIds('al').slice(0, 3)).toEqual([
      'c2',
      'c1',
      'c3',
    ]);
    drag.cancel('pointer-cancel');
  });

  it.each([
    { width: 80, height: 140, fits: false },
    { width: 140, height: 80, fits: true },
  ])(
    'checks the rotated footprint of a card entering vertical flow ($width × $height)',
    ({ width, height, fits }) => {
      const card = createNode('rect', {
        transform: { width, height, rotation: 90 },
      });
      const destination = createNode('frame', {
        transform: { width: 100, height: 100 },
        children: {
          flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' },
        },
      });
      expect(fitsAutoLayoutDrop(card, destination)).toBe(fits);
    },
  );

  it.each([
    { grab: 10, card: 'c1', delta: 1, step: 44, next: ['c2', 'c1', 'c3'] },
    { grab: 90, card: 'c1', delta: 1, step: 44, next: ['c2', 'c1', 'c3'] },
    { grab: 200, card: 'c2', delta: -1, step: 44, next: ['c2', 'c1', 'c3'] },
    { grab: 55, card: 'c1', delta: 1, step: 66, next: ['c2', 'c1', 'c3'] },
    {
      grab: 10,
      card: 'c1',
      delta: 1,
      step: 44,
      next: ['c2', 'c1', 'c3'],
      vertical: true,
    },
    {
      grab: 50,
      card: 'c1',
      delta: 1,
      step: 44,
      next: ['c2', 'c1', 'c3'],
      wrap: true,
    },
  ])(
    'reorders at 40% from grip $grab in direction $delta (Wrap=$wrap)',
    async ({ grab, card, delta, step, next, vertical, wrap }) => {
      const { drag, graph, context, localScene, canvasRect } = setup({
        autoLayout: true,
        select: [card],
      });
      if (wrap) {
        graph.updateComponent('al', 'transform', { width: 400 });
        graph.updateComponent('al', 'children', {
          flexLayout: {
            ...graph.getNode('al')!.components.children!.flexLayout!,
            wrap: true,
          },
        });
      }
      if (step === 66) {
        graph.updateComponent('c2', 'transform', { width: 155 });
        graph.updateComponent('c3', 'transform', { x: 275 });
      }
      if (vertical) {
        graph.updateComponent('al', 'transform', { height: 400 });
        graph.updateComponent('al', 'children', {
          flexLayout: {
            ...graph.getNode('al')!.components.children!.flexLayout!,
            direction: 'vertical',
          },
        });
        graph.updateComponent('c2', 'transform', { x: 0, y: 110 });
        graph.updateComponent('c3', 'transform', { x: 0, y: 220 });
      }
      press(drag, card, vertical ? 50 : grab, vertical ? grab : 50);
      const moveBy = (distance: number) => {
        const position = grab + distance * delta;
        const point = vertical
          ? { x: 50, y: position }
          : { x: position, y: 50 };
        drag.onPointerMove(
          pmove(point.x, point.y, { ctrlKey: true }),
          point,
          canvasRect,
        );
      };
      const order = () => localScene.getEffectiveChildIds('al');
      const original = ['c1', 'c2', 'c3'];
      moveBy(step - 1);
      expect(order()).toEqual(original);
      moveBy(step + 1);
      expect(order()).toEqual(next);
      moveBy(step - 1);
      expect(order()).toEqual(original);
      moveBy(step + 1);
      expect(readAutoLayoutInsertion(context)).toBeNull();
      await drag.onPointerUp(pup());
      expect(graph.getChildIds('al')).toEqual(next);
    },
  );

  it('uses the parent reorder over a neighboring frame even with the primary modifier', async () => {
    const { drag, graph, context, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    graph.removeNode('c2');
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 110, width: 100, height: 100 },
        }),
        id: 'card',
      },
      'al',
      1,
    );
    press(drag, 'c1', 90, 50);
    drag.onPointerMove(
      pmove(135, 50, { metaKey: true, ctrlKey: true }),
      { x: 135, y: 50 },
      canvasRect,
    );
    expect(readAutoLayoutInsertion(context)).toBeNull();
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(['card', 'c1', 'c3']);
  });

  it('lets a card leave for the canvas over a protruding sibling frame', async () => {
    const { drag, graph, context, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 420, width: 100, height: 100 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          },
        }),
        id: 'outside',
      },
      'al',
    );
    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(450, 50), { x: 450, y: 50 }, canvasRect);
    expect(readAutoLayoutInsertion(context)).toBeNull();
    await drag.onPointerUp(pup());
    expect(graph.getNode('c1')?.parentId).toBeNull();
  });

  it('updates the visible insertion line as a sibling leaves and returns without pointer input', async () => {
    const s = setup({ autoLayout: true, select: ['external'] });
    s.graph.addNode({
      ...createNode('rect', {
        transform: { x: 500, y: 0, width: 90, height: 90 },
      }),
      id: 'external',
    });
    const harness = createStagingHarness(s.graph, {
      host: { getActivePageId: () => 'page-1' },
    });
    s.context.staging = harness.staging;
    const drag = startSession(s, 'external', { x: 545, y: 45 });
    const line = () =>
      collectAutoLayoutCanvasChrome({
        context: s.context,
        pointer: { x: 150, y: 50 },
      }).marks.find(({ kind }) => kind === 'insertion-slot')?.points[0].x;
    try {
      drag.sample(at(150, 50));
      expect(line()).toBe(105);
      const departure = harness.staging.beginDeparture({
        pageId: 'page-1',
        rootIds: ['c2'],
      });
      expect(line()).toBe(160);
      expect(s.localScene.getEffectiveParentId('external')).toBeNull();
      departure.end();
      expect(line()).toBe(105);
      expect((await drag.finish()).kind).toBe('committed');
      expect(s.graph.getChildIds('al')).toEqual(['c1', 'external', 'c2', 'c3']);
      expect(line()).toBeUndefined();
    } finally {
      drag.cancel('pointer-cancel');
      harness.dispose();
    }
  });

  it('reflows a held reorder on membership changes and ignores unrelated subtrees', async () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.addNode({
      ...createNode('frame', {
        transform: { x: 900, y: 0, width: 100, height: 100 },
      }),
      id: 'outside',
    });
    const harness = createStagingHarness(s.graph, {
      host: { getActivePageId: () => 'page-1' },
    });
    s.context.staging = harness.staging;
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    const position = (id: string) =>
      s.presence.current?.overrides.get(id)?.transform?.x;
    try {
      drag.sample(at(150, 50));
      expect(position('c2')).toBe(0);
      expect(position('c3')).toBeUndefined();
      // The fixture's `tryReleaseLocks` is already a mock: count only the
      // calls from here on.
      const resolve = vi.mocked(s.context.state.tryReleaseLocks);
      resolve.mockClear();
      const unrelated = harness.staging.beginDeparture({
        pageId: 'page-1',
        rootIds: ['outside'],
      });
      expect(harness.staging.isStaged('outside')).toBe(true);
      unrelated.end();
      expect(resolve).not.toHaveBeenCalled();
      const departure = harness.staging.beginDeparture({
        pageId: 'page-1',
        rootIds: ['c2'],
      });
      expect(position('c3')).toBe(0);
      expect(readAutoLayoutInsertion(s.context)).toBeNull();
      departure.end();
      expect(position('c2')).toBe(0);
      expect(position('c3')).toBeUndefined();
      expect((await drag.finish()).kind).toBe('committed');
      expect(s.graph.getChildIds('al')).toEqual(['c2', 'c1', 'c3']);
    } finally {
      drag.cancel('pointer-cancel');
      harness.dispose();
    }
  });

  it('shows no insertion line for a move within the same parent', async () => {
    const { drag, context, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(65, 50), { x: 65, y: 50 }, canvasRect);
    const marks = () =>
      collectAutoLayoutCanvasChrome({ context, pointer: null }).marks;
    const parentOutline = [
      expect.objectContaining({ kind: 'content-dash', color: 0x0d99ffff }),
    ];
    expect(marks()).toEqual(parentOutline);
    drag.onPointerMove(pmove(150, 50), { x: 150, y: 50 }, canvasRect);
    expect(marks()).toEqual(parentOutline);
    await drag.onPointerUp(new PointerEvent('pointercancel'));
    expect(marks()).toEqual(parentOutline);
  });

  it.each([
    {
      direction: 'horizontal' as const,
      wrap: false,
      point: { x: 350, y: 50 },
    },
    {
      direction: 'vertical' as const,
      wrap: false,
      point: { x: 50, y: 350 },
    },
    {
      direction: 'horizontal' as const,
      wrap: true,
      point: { x: 150, y: 150 },
    },
  ])(
    'keeps $direction Wrap=$wrap live order and commit on one slot without an insertion line',
    async ({ direction, wrap, point }) => {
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
      press(drag, 'c1', 50, 50);
      drag.onPointerMove(pmove(point.x, point.y), point, canvasRect);
      expect(readAutoLayoutInsertion(context)).toBeNull();
      expect(
        localScene.getEffectiveChildEntries('al').map(({ id }) => id),
      ).toEqual(['c2', 'c3', 'c1']);
      await drag.onPointerUp(pup());
      expect(graph.getChildIds('al')).toEqual(['c2', 'c3', 'c1']);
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
    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(75, 50), { x: 75, y: 50 }, canvasRect);
    expect(readAutoLayoutInsertion(context)).toBeNull();
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(['c2', 'c1', 'c3']);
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
    press(drag, 'c1', start.x, start.y);
    drag.onPointerMove(pmove(point.x, point.y), point, canvasRect);
    expect(readAutoLayoutInsertion(context)).toBeNull();
    const center = mapAffinePoint(affine, { x: 50, y: 50 });
    expect(presence.current!.overrides.get('c2')!.transform!.x).toBeCloseTo(
      center.x - 50,
    );
    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(['c2', 'c3', 'c1']);
    expect(graph.getNode('c2')!.components.transform.x).toBeCloseTo(0);
    expect(graph.getNode('c2')!.components.transform.y).toBeCloseTo(0);
  });

  it('updates the reorder travel threshold when a neighbor is resized during the drag', () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    drag.sample(at(75, 50));
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c1', 'c2', 'c3']);

    s.graph.updateComponent('c2', 'transform', { width: 180 });
    materializeSceneGeometry(s.graph, ['al']);
    drag.sample(at(100, 50));
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c1', 'c2', 'c3']);

    drag.sample(at(140, 50));
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c2', 'c1', 'c3']);
    drag.cancel('pointer-cancel');
    expect(s.localScene.isEmpty()).toBe(true);
  });

  it('updates the 40 percent reorder threshold after a visible preview resizes a neighbor', () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    drag.sample(at(75, 50));
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c1', 'c2', 'c3']);

    const resize = s.localScene.forOwner(Symbol('remote-resize'));
    resize.overrideNode('c2', { transform: { width: 180 } });
    drag.sample(at(100, 50));
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c1', 'c2', 'c3']);
    drag.sample(at(140, 50));
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c2', 'c1', 'c3']);
    drag.cancel('pointer-cancel');
    resize.clear();
    expect(s.localScene.isEmpty()).toBe(true);
  });

  it('shows only a line for a different Auto Layout and delays destination reflow until release', async () => {
    vi.useFakeTimers();
    try {
      const { drag, graph, context, localScene, presence, canvasRect } = setup({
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
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 10, y: 10, width: 100, height: 100 },
          }),
          id: 'destination-child',
        },
        'destination',
      );
      graph.updateComponent('c1', 'appearance', { opacity: 0.8 });
      press(drag, 'c1', 50, 50);
      drag.onPointerMove(pmove(70, 50), { x: 70, y: 50 }, canvasRect);
      expect(readAutoLayoutInsertion(context)).toBeNull();
      drag.onPointerMove(pmove(530, 50), { x: 530, y: 50 }, canvasRect);
      const marker = readAutoLayoutInsertion(context)!;
      expect(marker).toMatchObject({
        parentId: 'destination',
        flowSlot: 0,
        structuralIndex: 0,
        enteringParent: true,
      });
      const [start, end] = marker.segment;
      expect(
        collectAutoLayoutCanvasChrome({ context, pointer: null }).marks,
      ).toEqual([
        {
          kind: 'insertion-slot',
          points: [start, end, start, end],
          color: 0x0d99ffff,
          state: 'emphasized',
        },
      ]);
      vi.advanceTimersByTime(50);
      expect(localScene.getEffectiveChildIds('destination')).toEqual([
        'destination-child',
      ]);
      expect(presence.current?.overrides.has('destination-child')).toBe(false);
      expect(graph.getNode('c1')?.parentId).toBe('al');
      expect(localScene.getEffectiveChildIds(null).at(-1)).toBe('c1');
      expect(
        localScene.getEffectiveNode('c1')?.components.appearance.opacity,
      ).toBe(0.4);
      await drag.onPointerUp(pup());
      expect(graph.getChildIds('destination')[marker.structuralIndex]).toBe(
        'c1',
      );
      materializeSceneGeometry(graph, ['destination']);
      expect(graph.getNode('c1')?.components.transform.x).toBe(10);
      expect(graph.getNode('destination-child')?.components.transform.x).toBe(
        120,
      );
      expect(readAutoLayoutInsertion(context)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['visible', 'departing', 'removed'] as const)(
    'places and undoes an external child with a %s middle sibling',
    async (middle) => {
      const doc = new NoopNativeY.Doc();
      const nodes = doc.getMap<NoopNativeY.Map<unknown>>('nodes');
      const user = { kind: 'drag' };
      const graph = new NoopNativeSceneGraph(doc, nodes, user);
      const s = setup({ autoLayout: true, select: ['external'] }, graph);
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 500, y: 0, width: 90, height: 90 },
        }),
        id: 'external',
      });
      const harness = createStagingHarness(graph, {
        host: { getActivePageId: () => 'page-1' },
      });
      s.context.staging = harness.staging;
      const undo = new NoopNativeY.UndoManager(nodes, {
        trackedOrigins: new Set([user]),
      });
      const session = startSession(s, 'external', { x: 545, y: 45 });
      try {
        session.sample(at(150, 50));
        expect(readAutoLayoutInsertion(s.context)?.segment[0].x).toBe(105);
        if (middle !== 'visible') {
          const version = graph.getVersion();
          harness.staging.beginDeparture({ pageId: 'page-1', rootIds: ['c2'] });
          expect(graph.getVersion()).toBe(version);
          session.sample(at(150, 50));
          expect(readAutoLayoutInsertion(s.context)).toMatchObject({
            parentId: 'al',
            flowSlot: 1,
            structuralIndex: 2,
            segment: [
              { x: 160, y: 0 },
              { x: 160, y: 100 },
            ],
          });
        }
        if (middle === 'removed')
          doc.transact(() => graph.removeNode('c2'), 'agent');
        expect((await session.finish()).kind).toBe('committed');
        const order =
          middle === 'visible'
            ? ['c1', 'external', 'c2', 'c3']
            : middle === 'departing'
              ? ['c1', 'c2', 'external', 'c3']
              : ['c1', 'external', 'c3'];
        expect(graph.getChildIds('al')).toEqual(order);
        expect(undo.undoStack).toHaveLength(1);
        undo.undo();
        expect(graph.getNode('external')?.parentId).toBeNull();
        expect(graph.getChildIds('al')).toEqual(
          order.filter((id) => id !== 'external'),
        );
      } finally {
        session.cancel('pointer-cancel');
        undo.destroy();
        harness.dispose();
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it('uses the current insertion slot when a destination child changes before release', async () => {
    const s = setup({ autoLayout: true, select: ['external'] });
    s.graph.addNode({
      ...createNode('rect', {
        transform: { x: 500, y: 30, width: 40, height: 40 },
      }),
      id: 'external',
    });
    const session = startSession(s, 'external', { x: 520, y: 50 });
    session.sample(at(130, 50));
    expect(readAutoLayoutInsertion(s.context)?.flowSlot).toBe(1);

    s.graph.updateComponent('c1', 'transform', { width: 300 });
    await session.finish();
    expect(s.graph.getChildIds('al')).toEqual(['external', 'c1', 'c2', 'c3']);
  });

  it.each([
    { acrossBlank: true, hug: true },
    { acrossBlank: false, hug: true },
    { acrossBlank: true, hug: false },
  ])(
    'uses the live outer insertion line after departure (blank=$acrossBlank, hug=$hug)',
    ({ acrossBlank, hug }) => {
      const s = setup({ autoLayout: true, select: ['c1'] });
      const vertical = {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'vertical' as const,
        sizing: { horizontal: 'hug', vertical: 'hug' } as const,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 10 } as const,
      };
      s.graph.updateComponent('al', 'children', { flexLayout: vertical });
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { width: 300, height: 100 },
            children: {
              flexLayout: hug
                ? vertical
                : {
                    ...vertical,
                    sizing: { horizontal: 'fixed', vertical: 'fixed' },
                  },
            },
          }),
          id: 'inner',
        },
        'al',
      );
      s.graph.moveNode('c1', 'inner');
      s.graph.moveNode('c2', 'inner');
      s.graph.updateComponent('c1', 'transform', { width: 300, height: 40 });
      s.graph.updateComponent('c2', 'transform', { width: 60, height: 50 });
      s.graph.updateComponent('c3', 'transform', { width: 100, height: 80 });
      s.graph.reorderChildren('al', ['inner', 'c3']);
      materializeSceneGeometry(s.graph, ['c1', 'c2', 'c3', 'inner', 'al']);
      expect(s.graph.getNode('al')?.components.transform.width).toBe(300);

      const project = vi.spyOn(WireAutoLayout, 'projectWireAutoLayout');
      const session = startSession(s, 'c1', { x: 20, y: 20 });
      const move = (x: number, y: number) =>
        session.sample({
          pointerWorld: { x, y },
          modifiers: { ...MOVE_MODIFIERS, primary: true, snapBypass: true },
        });
      try {
        if (acrossBlank) {
          move(600, 400);
          expect(s.localScene.getEffectiveParentId('c1')).toBeNull();
        }
        move(50, 125);
        expect(readAutoLayoutInsertion(s.context)).toMatchObject({
          parentId: 'al',
          flowSlot: hug ? 2 : 1,
          segment: hug
            ? [
                { x: 0, y: 140 },
                { x: 100, y: 140 },
              ]
            : [
                { x: 0, y: 105 },
                { x: 300, y: 105 },
              ],
        });
        const preparations = project.mock.calls.length;
        expect(preparations > 0).toBe(hug);
        for (let x = 51; x <= 65; x++) move(x, 125);
        expect(project).toHaveBeenCalledTimes(preparations);
        if (hug) {
          s.graph.updateComponent('c3', 'transform', { width: 140 });
          move(66, 125);
          expect(readAutoLayoutInsertion(s.context)?.segment[1].x).toBe(140);
          expect(project).toHaveBeenCalledTimes(preparations + 1);
        }
      } finally {
        session.cancel('pointer-cancel');
        project.mockRestore();
      }
      expect(s.localScene.isEmpty()).toBe(true);
      expect(readAutoLayoutInsertion(s.context)).toBeNull();
      expect(s.graph.getNode('c1')?.parentId).toBe('inner');
    },
  );

  it.each([
    { point: { x: 240, y: 70 }, expected: null, fillDepth: 0 },
    { point: { x: 85, y: 70 }, expected: 'destination', fillDepth: 0 },
    { point: { x: 85, y: 70 }, expected: 'nested', fillDepth: 1 },
    { point: { x: 85, y: 70 }, expected: 'nested', fillDepth: 2 },
  ])(
    'uses live insertion hit bounds after departure ($expected, Fill=$fillDepth)',
    async ({ point, expected, fillDepth }) => {
      const s = setup({ autoLayout: true, select: ['c1'] });
      const fill = fillDepth > 0;
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'vertical' as const,
        sizing: { horizontal: 'hug', vertical: 'hug' } as const,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 10 } as const,
      };
      s.graph.updateComponent('al', 'children', { flexLayout: layout });
      s.graph.addNode(
        {
          ...createNode('frame', { children: { flexLayout: layout } }),
          id: 'inner',
        },
        'al',
      );
      s.graph.moveNode('c1', 'inner');
      s.graph.moveNode('c2', 'inner');
      s.graph.updateComponent('c1', 'transform', { width: 300, height: 40 });
      s.graph.updateComponent('c2', 'transform', { width: 60, height: 50 });
      s.graph.updateComponent('c3', 'transform', { width: 100, height: 80 });
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { width: 100, height: 35 },
            children: {
              flexLayout: {
                ...layout,
                direction: fill ? 'horizontal' : 'vertical',
                alignment: {
                  horizontal: fill ? 'end' : 'start',
                  vertical: 'start',
                },
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
              },
            },
            ...(fill && {
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                sizing: { horizontal: 'fill', vertical: 'fixed' },
              },
            }),
          }),
          id: 'destination',
        },
        'al',
      );
      if (fillDepth === 2) {
        s.graph.addNode(
          {
            ...createNode('frame', {
              transform: { width: 100, height: 35 },
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                sizing: { horizontal: 'fill', vertical: 'fixed' },
              },
              children: {
                flexLayout: {
                  ...layout,
                  direction: 'horizontal',
                  alignment: { horizontal: 'end', vertical: 'start' },
                  sizing: { horizontal: 'fixed', vertical: 'fixed' },
                },
              },
            }),
            id: 'middle-fill',
          },
          'destination',
        );
      }
      if (fill) {
        s.graph.addNode(
          {
            ...createNode('frame', {
              transform: { width: 40, height: 30 },
              children: {
                flexLayout: {
                  ...layout,
                  sizing: { horizontal: 'fixed', vertical: 'fixed' },
                },
              },
            }),
            id: 'nested',
          },
          fillDepth === 2 ? 'middle-fill' : 'destination',
        );
      }
      s.graph.reorderChildren('al', ['inner', 'destination', 'c3']);
      materializeSceneGeometry(s.graph, [
        'c1',
        'c2',
        'c3',
        'inner',
        'destination',
        'al',
      ]);
      expect(s.graph.getNode('al')?.components.transform.width).toBe(300);
      expect(s.graph.getNode('destination')?.components.transform.y).toBe(110);

      const insertionIndex = new SpatialIndex();
      reconcileSpatialIndex(s.graph, insertionIndex, new Set(['__all__']));
      Object.assign(s.context, {
        insertionIndex,
        insertionIndexGraph: s.graph,
        insertionIndexVersion: s.graph.getVersion(),
      });
      expect(
        insertionIndex.search({ ...point, width: 0, height: 0 }),
      ).not.toContain(fill ? 'nested' : 'destination');
      const serializer = new DeltaSerializerV2(s.graph, s.localScene);
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      const session = startSession(s, 'c1', { x: 20, y: 20 });
      const move = (pointerWorld: typeof point) =>
        session.sample({
          pointerWorld,
          modifiers: { ...MOVE_MODIFIERS, primary: true, snapBypass: true },
        });
      move({ x: 600, y: 400 });
      expect(s.localScene.getEffectiveParentId('c1')).toBeNull();
      // The frame loop forwards the dirty id from the LocalScene reparent.
      applyDeltaV2ToPool(
        pool,
        serializer.serializeIncremental(new Set(['c1'])),
      );
      const project = vi.spyOn(WireAutoLayout, 'projectWireAutoLayout');
      try {
        move(point);
        const marker = readAutoLayoutInsertion(s.context);
        expect(marker?.parentId ?? null).toBe(expected);
        if (fill) {
          const destination = pool.get(serializer.internedId('destination')!);
          const child = pool.get(serializer.internedId('nested')!);
          expect(destination).toMatchObject({ y: 60, w: 100 });
          if (fillDepth === 2) {
            expect(
              pool.get(serializer.internedId('middle-fill')!),
            ).toMatchObject({ w: 100 });
          }
          expect(child).toMatchObject({ x: 60, y: 0, w: 40 });
          expect(marker?.segment).toEqual([
            { x: 60, y: 60 },
            { x: 100, y: 60 },
          ]);
          const preparations = project.mock.calls.length;
          move({ x: 86, y: 70 });
          move({ x: 87, y: 70 });
          expect(project).toHaveBeenCalledTimes(preparations);
        }
        expect((await session.finish()).kind).toBe('committed');
        expect(s.graph.getNode('c1')?.parentId).toBe(expected);
        expect(s.localScene.isEmpty()).toBe(true);
      } finally {
        session.cancel('pointer-cancel');
        serializer.dispose();
        project.mockRestore();
      }
    },
  );

  it('refuses release when the marked Auto Layout becomes locked', async () => {
    const s = setup({ autoLayout: true, select: ['external'] });
    s.graph.addNode({
      ...createNode('rect', {
        transform: { x: 500, y: 30, width: 40, height: 40 },
      }),
      id: 'external',
    });
    const session = startSession(s, 'external', { x: 520, y: 50 });
    session.sample(at(130, 50));
    expect(readAutoLayoutInsertion(s.context)?.parentId).toBe('al');

    s.graph.updateComponent('al', 'appearance', { locked: true });
    await expect(session.finish()).resolves.toEqual({
      kind: 'failed',
      reason: 'illegal-destination',
    });
    expect(s.rec.commits).toHaveLength(0);
  });

  it.each<{
    layout: 'ordinary' | 'vertical' | 'horizontal';
    width: number;
    height: number;
    hug?: boolean;
    wrap?: boolean;
    expected: 'nested' | 'outer';
  }>([
    { layout: 'ordinary', width: 140, height: 140, expected: 'nested' },
    { layout: 'ordinary', width: 75, height: 140, expected: 'outer' },
    { layout: 'ordinary', width: 140, height: 75, expected: 'outer' },
    { layout: 'vertical', width: 140, height: 75, expected: 'nested' },
    { layout: 'vertical', width: 75, height: 140, expected: 'outer' },
    { layout: 'horizontal', width: 75, height: 140, expected: 'nested' },
    { layout: 'horizontal', width: 140, height: 75, expected: 'outer' },
    {
      layout: 'horizontal',
      width: 140,
      height: 75,
      hug: true,
      expected: 'outer',
    },
    {
      layout: 'horizontal',
      width: 75,
      height: 140,
      wrap: true,
      expected: 'outer',
    },
  ])(
    'chooses $expected in a $width × $height $layout nested frame',
    async ({ layout, width, height, hug, wrap, expected }) => {
      const { drag, graph, context, canvasRect } = setup({
        autoLayout: true,
        select: ['c1'],
      });
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 500, width: 400, height: 250 },
        }),
        id: 'outer',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 10, y: 10, width, height },
            ...(layout !== 'ordinary' && {
              children: {
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  direction: layout,
                  sizing: {
                    horizontal: 'fixed',
                    vertical: hug ? 'hug' : 'fixed',
                  },
                  wrap: wrap === true,
                },
              },
            }),
          }),
          id: 'nested',
        },
        'outer',
      );
      press(drag, 'c1', 50, 50);
      drag.onPointerMove(pmove(550, 50), { x: 550, y: 50 }, canvasRect);
      expect(readAutoLayoutInsertion(context)?.parentId ?? null).toBe(
        layout !== 'ordinary' && expected === 'nested' ? 'nested' : null,
      );
      await drag.onPointerUp(pup());
      expect(graph.getNode('c1')?.parentId).toBe(expected);
    },
  );

  it('marks the receiving Auto Layout when its ordinary child is too small', async () => {
    const { drag, graph, context, canvasRect } = setup({
      autoLayout: true,
      select: ['r1'],
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 500, y: 20, width: 100, height: 100 },
      }),
      id: 'r1',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 160, y: 10, width: 65, height: 100 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          },
        }),
        id: 'small-frame',
      },
      'al',
    );
    press(drag, 'r1', 550, 50);
    drag.onPointerMove(pmove(190, 50), { x: 190, y: 50 }, canvasRect);
    expect(readAutoLayoutInsertion(context)?.parentId).toBe('al');
    await drag.onPointerUp(pup());
    expect(graph.getNode('r1')?.parentId).toBe('al');
  });

  it.each(['Move', 'Duplicate'] as const)(
    'restores opacity and hierarchy when a %s leaves the destination and is cancelled',
    (mode) => {
      const s = setup({ autoLayout: true, select: ['r1'] });
      s.graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 500, y: 20, width: 100, height: 100 },
            appearance: { opacity: 0.8 },
          }),
          id: 'r1',
        },
        null,
        0,
      );
      const sourceOrder = s.graph.getRootIds();
      const session = startSession(s, 'r1', { x: 550, y: 50 });
      session.sample(inMode(mode, 100, 50));
      expect(readAutoLayoutInsertion(s.context)?.parentId).toBe('al');
      const carriedId = [...s.selectedIds][0]!;
      const opacity = () =>
        s.localScene.getEffectiveNode(carriedId)?.components.appearance.opacity;
      expect(s.localScene.getEffectiveChildIds(null).at(-1)).toBe(carriedId);
      expect(opacity()).toBe(0.4);
      if (mode === 'Duplicate') {
        expect(carriedId).not.toBe('r1');
        expect(
          s.localScene.getEffectiveNode('r1')?.components.appearance.opacity,
        ).toBe(0.8);
      }

      session.sample(inMode(mode, 700, 400));
      expect(readAutoLayoutInsertion(s.context)).toBeNull();
      expect(opacity()).toBe(0.8);
      if (mode === 'Move')
        expect(s.localScene.getEffectiveChildIds(null)).toEqual(sourceOrder);
      session.cancel('pointer-cancel');
      expect(s.localScene.isEmpty()).toBe(true);
      expect(s.graph.getRootIds()).toEqual(sourceOrder);
      expect(s.rec.commits).toHaveLength(0);
    },
  );

  it.each([
    ['Move', false],
    ['Duplicate', false],
    ['Move', true],
    ['Duplicate', true],
  ] as const)(
    'keeps the complete carried subtree affine while floating during a %s between Auto Layout parents (via blank=%s)',
    async (mode, viaBlank) => {
      const s = setup({ autoLayout: true, select: ['c1'] });
      const source = s.graph.getNode('al')!;
      const publish = vi.fn(s.presence.provider.publishLocalScenePreview);
      s.presence.provider.publishLocalScenePreview = publish;
      s.graph.addNode({
        ...createNode('frame', {
          transform: { width: 1400, height: 480, skew: 25 },
        }),
        id: 'outer',
      });
      s.graph.moveNode('al', 'outer');
      s.graph.updateComponent('al', 'transform', { rotation: 30 });
      s.graph.updateComponent('al', 'children', { clipContent: true });
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 700, width: 400, height: 200, rotation: 30 },
            children: { flexLayout: source.components.children!.flexLayout! },
          }),
          id: 'destination',
        },
        'outer',
      );
      s.graph.removeNode('c1');
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { width: 100, height: 100, rotation: 15 },
          }),
          id: 'c1',
        },
        'al',
        0,
      );
      s.graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 10, y: 20, width: 20, height: 10, rotation: -12 },
          }),
          id: 'detail',
        },
        'c1',
      );
      materializeSceneGeometry(s.graph, ['al', 'destination']);
      reconcileSpatialIndex(
        s.graph,
        s.context.spatialIndex,
        new Set(['__all__']),
      );

      const before = nodeWorldAffine(s.graph, 'detail');
      const start = mapAffinePoint(nodeWorldAffine(s.graph, 'c1'), {
        x: 50,
        y: 50,
      });
      const point = mapAffinePoint(nodeWorldAffine(s.graph, 'destination'), {
        x: 130,
        y: 90,
      });
      const drag = startSession(s, 'c1', start);
      const receiverScene = new LocalScene(s.graph);
      const receiverPresence = makePresence().provider;
      receiverPresence.getRemoteCollaborators = () => [
        {
          id: 'peer',
          connectionId: 'peer',
          userId: 'peer',
          viewId: 'peer',
          pageId: 'page-1',
          cursor: null,
          selectedNodeIds: [],
          name: 'Peer',
          color: 0,
          scenePreview: publish.mock.lastCall?.[0] ?? undefined,
          gesture: s.presence.current ?? undefined,
        },
      ];
      const receiver = new RemoteSceneProjection(
        s.context.state,
        receiverPresence,
        receiverScene,
        () => {},
      );
      const remoteGraph = effectiveSceneGraph(s.graph, receiverScene);
      const sample = (
        point: { x: number; y: number },
        sampledMode: SampledMode,
        entering: boolean,
      ) => {
        const sample = inMode(sampledMode, point.x, point.y);
        drag.sample({
          ...sample,
          modifiers: { ...sample.modifiers, snapBypass: true },
        });
        expect(readAutoLayoutInsertion(s.context)?.parentId ?? null).toBe(
          entering ? 'destination' : null,
        );
        const drawn = drawnSceneRead(s.context).graph;
        const carriedId = [...s.selectedIds][0]!;
        const [detail] = drawn.getChildIds(carriedId);
        const lifted = nodeWorldAffine(drawn, detail!);
        for (const axis of ['a', 'b', 'c', 'd'] as const)
          expect(lifted[axis]).toBeCloseTo(before[axis], 7);
        expect(lifted.tx - before.tx).toBeCloseTo(point.x - start.x, 0);
        expect(lifted.ty - before.ty).toBeCloseTo(point.y - start.y, 0);
        const carrierIds = [...s.localScene.ghostIds()].filter(
          (id) => !s.localScene.getEffectiveNode(id)?.name,
        );
        expect(carrierIds).toHaveLength(2);
        const [preview] = publish.mock.lastCall ?? [];
        receiver.update();
        const remotePose = nodeWorldAffine(remoteGraph, detail!);
        for (const axis of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
          expect(remotePose[axis]).toBeCloseTo(lifted[axis], 7);
        }
        expect(
          preview?.reparents.find(({ nodeId }) => nodeId === carriedId)
            ?.parentId,
        ).toBe(carrierIds.at(-1));
        expect(
          s.localScene.getEffectiveNode(carriedId)?.components.appearance
            .opacity,
        ).toBe(entering ? 0.5 : 1);
        if (entering) {
          expect(preview?.overrides.get(carriedId)?.appearance?.opacity).toBe(
            0.5,
          );
        }
        const sharedCarriers = preview?.ghosts.filter(({ node }) =>
          carrierIds.includes(node.id),
        );
        expect(
          sharedCarriers?.map(({ node, parentId }) => [node.id, parentId]),
        ).toEqual([
          [carrierIds[0], null],
          [carrierIds[1], carrierIds[0]],
        ]);
        return { carriedId, detail };
      };
      if (viaBlank) {
        const blank = mapAffinePoint(nodeWorldAffine(s.graph, 'outer'), {
          x: 550,
          y: 620,
        });
        sample(blank, mode, false);
        sample(point, mode, true);
        sample(point, mode === 'Move' ? 'Duplicate' : 'Move', true);
        sample(blank, mode, false);
      }
      const { carriedId, detail } = sample(point, mode, true);
      const remoteParent = receiverScene.getEffectiveParentId(carriedId);
      expect(remoteParent).not.toBeNull();
      sample({ x: point.x + 5, y: point.y }, mode, true);
      expect(receiverScene.getEffectiveParentId(carriedId)).toBe(remoteParent);

      expect((await drag.finish()).kind).toBe('committed');
      receiver.update();
      expect(receiverScene.isEmpty()).toBe(true);
      receiver.dispose();
      expect(s.graph.getNode(carriedId)?.parentId).toBe('destination');
      const landed = nodeWorldAffine(s.graph, detail!);
      for (const axis of ['a', 'b', 'c', 'd'] as const)
        expect(landed[axis]).toBeCloseTo(before[axis], 7);
      expect(s.localScene.isEmpty()).toBe(true);
    },
  );

  it('settles a floating subtree at the page root when released over blank canvas', async () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.updateComponent('al', 'transform', { rotation: 30 });
    const start = mapAffinePoint(nodeWorldAffine(s.graph, 'c1'), {
      x: 50,
      y: 50,
    });
    const drag = startSession(s, 'c1', start);
    drag.sample({
      pointerWorld: { x: 700, y: 600 },
      modifiers: { ...MOVE_MODIFIERS, snapBypass: true },
    });
    expect(s.localScene.getEffectiveParentId('c1')).not.toBeNull();
    expect((await drag.finish()).kind).toBe('committed');
    expect(s.graph.getNode('c1')?.parentId).toBeNull();
    expect(s.graph.getNode('c1')?.components.transform).toMatchObject({
      x: 650,
      y: 550,
      rotation: 0,
    });
    expect(s.localScene.isEmpty()).toBe(true);
  });

  it.each([null, 'source'] as const)(
    'shares the floating basis after dwelling in a rotated frame (source=%s)',
    (originalParent) => {
      vi.useFakeTimers();
      const s = setup({ select: ['r1'] });
      const publish = vi.fn(s.presence.provider.publishLocalScenePreview);
      s.presence.provider.publishLocalScenePreview = publish;
      s.graph.addNode({
        ...createNode('frame', {
          transform: { width: 300, height: 300, rotation: 15 },
        }),
        id: 'source',
      });
      s.graph.addNode({
        ...createNode('frame', {
          transform: { x: 500, width: 400, height: 400, rotation: 45 },
        }),
        id: 'destination',
      });
      s.graph.updateComponent('r1', 'transform', {
        x: 30,
        y: 30,
        width: 60,
        height: 60,
      });
      if (originalParent) s.graph.moveNode('r1', originalParent);
      const start = mapAffinePoint(nodeWorldAffine(s.graph, 'r1'), {
        x: 30,
        y: 30,
      });
      const drag = startSession(s, 'r1', start);
      const receiverPresence = makePresence().provider;
      receiverPresence.getRemoteCollaborators = () => [
        {
          id: 'peer',
          connectionId: 'peer',
          userId: 'peer',
          viewId: 'peer',
          pageId: 'page-1',
          cursor: null,
          selectedNodeIds: [],
          name: 'Peer',
          color: 0,
          scenePreview: publish.mock.lastCall?.[0] ?? undefined,
          gesture: s.presence.current ?? undefined,
        },
      ];
      const receiverScene = new LocalScene(s.graph);
      const receiver = new RemoteSceneProjection(
        s.context.state,
        receiverPresence,
        receiverScene,
        () => {},
      );
      const move = (mode: SampledMode, x: number, y: number) => {
        const sample = inMode(mode, x, y);
        drag.sample({
          ...sample,
          modifiers: { ...sample.modifiers, primary: true, snapBypass: true },
        });
        receiver.update();
      };
      const compare = (scene: LocalScene, id: string) => {
        const local = nodeWorldAffine(drawnSceneRead(s.context).graph, id);
        expect(local.a).toBeCloseTo(Math.SQRT1_2, 7);
        expect(local.b).toBeCloseTo(Math.SQRT1_2, 7);
        const remote = nodeWorldAffine(effectiveSceneGraph(s.graph, scene), id);
        for (const axis of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
          expect(remote[axis]).toBeCloseTo(local[axis], 7);
        }
      };
      try {
        move('Move', 700, 200);
        vi.advanceTimersByTime(300);
        receiver.update();
        expect(receiverScene.getEffectiveParentId('r1')).toBe('destination');
        compare(receiverScene, 'r1');
        move('Move', 950, 530);
        compare(receiverScene, 'r1');
        move('Duplicate', 951, 531);
        const [copy] = s.selectedIds;
        expect(copy).toBeDefined();
        compare(receiverScene, copy!);

        const lateScene = new LocalScene(s.graph);
        const lateReceiver = new RemoteSceneProjection(
          s.context.state,
          receiverPresence,
          lateScene,
          () => {},
        );
        try {
          compare(lateScene, copy!);
        } finally {
          lateReceiver.dispose();
        }

        move('Duplicate', 700, 200);
        vi.advanceTimersByTime(300);
        receiver.update();
        const [preview] = publish.mock.lastCall ?? [];
        expect(preview?.ghosts.map(({ node }) => node.id)).toEqual([copy]);
        expect(receiverScene.getEffectiveParentId(copy!)).toBe('destination');
        drag.cancel('pointer-cancel');
        receiver.update();
        expect(receiverScene.isEmpty()).toBe(true);
      } finally {
        drag.cancel('pointer-cancel');
        receiver.dispose();
        vi.useRealTimers();
      }
    },
  );

  it.each([
    { width: 180, force: false, parentId: 'nested' },
    { width: 75, force: false, parentId: null },
    { width: 75, force: true, parentId: 'nested' },
  ])(
    'uses the nested destination and fit rule (width=$width, modifier=$force)',
    async ({ width, force, parentId }) => {
      const { drag, graph, context, canvasRect } = setup({
        autoLayout: true,
        select: ['c1'],
      });
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 500, width: 400, height: 250 },
        }),
        id: 'outer',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 370, width, height: 140 },
            children: {
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                direction: 'vertical',
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
              },
            },
          }),
          id: 'nested',
        },
        'outer',
      );
      // The target extends outside its unclipped wrapper. A rejected nested
      // frame has no alternate target here.
      graph.updateComponent('outer', 'children', { clipContent: false });
      press(drag, 'c1', 50, 50);
      drag.onPointerMove(
        pmove(920, 50, { metaKey: force, ctrlKey: force }),
        { x: 920, y: 50 },
        canvasRect,
      );
      expect(readAutoLayoutInsertion(context)?.parentId ?? null).toBe(parentId);
      await drag.onPointerUp(pup());
      expect(graph.getNode('c1')?.parentId).toBe(parentId);
    },
  );

  it('clears the destination line on return and restores the original reorder preview', async () => {
    const { drag, graph, context, localScene, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 500, width: 400, height: 250 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        },
      }),
      id: 'destination',
    });
    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(550, 50), { x: 550, y: 50 }, canvasRect);
    expect(readAutoLayoutInsertion(context)?.enteringParent).toBe(true);
    drag.onPointerMove(pmove(100, 50), { x: 100, y: 50 }, canvasRect);
    expect(readAutoLayoutInsertion(context)).toBeNull();
    expect(localScene.getEffectiveChildIds('al')).toEqual(['c2', 'c1', 'c3']);
    await drag.onPointerUp(pcancel());
    expect(readAutoLayoutInsertion(context)).toBeNull();
    expect(graph.getChildIds('al')).toEqual(['c1', 'c2', 'c3']);
  });

  it.each([
    'before release',
    'before action admission',
    'and is removed before action admission',
  ] as const)(
    'rejects a pending Auto Layout drop when its destination departs %s',
    async (timing) => {
      const s = setup({
        autoLayout: true,
        select: ['external'],
      });
      const { graph, context, state } = s;
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 500, y: 0, width: 100, height: 100 },
        }),
        id: 'external',
      });
      const harness = createStagingHarness(graph, {
        host: { getActivePageId: () => 'page-1' },
      });
      context.staging = harness.staging;
      const session = startSession(s, 'external', { x: 550, y: 50 });
      try {
        session.sample(at(70, 50));
        expect(readAutoLayoutInsertion(context)?.parentId).toBe('al');
        const startDeparture = () => {
          const departure = harness.staging.beginDeparture({
            pageId: 'page-1',
            rootIds: ['al'],
          });
          expect(readAutoLayoutInsertion(context)).toBeNull();
          if (timing === 'and is removed before action admission') {
            graph.removeNode('al');
            departure.end();
            expect(harness.staging.isStaged('al')).toBe(false);
          }
        };
        if (timing === 'before release') startDeparture();
        else {
          const commit = state.commit;
          vi.spyOn(state, 'commit').mockImplementationOnce(
            async (label, action) => {
              await Promise.resolve();
              startDeparture();
              await commit(label, action);
            },
          );
        }
        await expect(session.finish()).resolves.toEqual({
          kind: 'failed',
          reason: 'illegal-destination',
        });
        expect(graph.getNode('external')?.parentId).toBeNull();
      } finally {
        session.cancel('pointer-cancel');
        harness.dispose();
      }
    },
  );

  it('walks drop targets once when leaving a reordered parent for root', () => {
    const { drag, graph, context, localScene, state, canvasRect } = setup({
      autoLayout: true,
      select: ['c1'],
    });
    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(250, 50), { x: 250, y: 50 }, canvasRect);
    expect(localScene.isReordered('c1')).toBe(true);

    const isEscapeLocked = vi.fn(() => false);
    vi.spyOn(state, 'getLocks').mockReturnValue({
      isEscapeLocked,
      isEnterLocked: () => false,
    });
    drag.onPointerMove(pmove(700, 400), { x: 700, y: 400 }, canvasRect);

    // Releasing a reorder only changes child order. A null target remains null,
    // so repeating the full traversal cannot discover a newly eligible node.
    expect(isEscapeLocked.mock.calls.length).toBeLessThanOrEqual(
      graph.getAllNodes().size,
    );
    expect(localScene.isReordered('c1')).toBe(false);
    expect(readAutoLayoutInsertion(context)).toBeNull();
    drag.destroy();
  });

  it.each(['lock', 'instance', 'instance-ancestor'] as const)(
    'suppresses destination insertion lines for %s',
    (restriction) => {
      const { drag, graph, context, selectedIds, canvasRect } = setup({
        autoLayout: true,
        select: [],
      });
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 500, y: 0, width: 100, height: 100 },
        }),
        id: 'external',
      });
      selectedIds.add('external');
      press(drag, 'external', 550, 50);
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
      // Passive parent context is allowed; structural controls remain hidden.
      expect(
        collectAutoLayoutCanvasChrome({ context, pointer: null }).marks.filter(
          (mark) => mark.kind !== 'content-dash',
        ),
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
      press(drag, 'slice', 550, 50);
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
        press(drag, 'external', 520, 50);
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
        const { drag, graph, context, localScene, selectedIds, canvasRect } =
          setup({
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
        press(drag, 'external', 520, 50);
        drag.onPointerMove(pmove(point.x, point.y), point, canvasRect);
        expect(localScene.getEffectiveParentId('external')).toBeNull();
        expect(readAutoLayoutInsertion(context)).toMatchObject({
          parentId: 'al',
          flowSlot,
          structuralIndex,
          enteringParent: true,
          segment: [
            { x: markerX, y: 0 },
            { x: markerX, y: 100 },
          ],
        });
        await drag.onPointerUp(pup());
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

    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(360, 50), { x: 360, y: 50 }, canvasRect);
    expect(readAutoLayoutInsertion(context)).toBeNull();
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

describe('NodeDragInteraction: reparent on dwell via LocalScene', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    setInteractionCostRecording(false);
  });

  it.each([false, true])(
    'falls back to the containing frame if its child shrinks before release (dwelled=%s)',
    async (dwelled) => {
      const s = setup({ withFrame: true, select: ['r1'] });
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 25, y: 25, width: 140, height: 140 },
          }),
          id: 'nested',
        },
        'f1',
      );
      const session = startSession(s, 'r1', { x: 50, y: 50 });
      session.sample(at(475, 75));
      if (dwelled) vi.advanceTimersByTime(50);
      expect(s.localScene.getEffectiveParentId('r1')).toBe(
        dwelled ? 'nested' : null,
      );

      s.graph.updateComponent('nested', 'transform', { width: 75 });
      await session.finish();
      expect(s.graph.getNode('r1')?.parentId).toBe('f1');
    },
  );

  it('does not briefly enter an outdated frame when dwell expires', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    session.sample(at(475, 75));
    s.graph.addNode({
      ...createNode('frame', {
        transform: { x: 450, y: 0, width: 300, height: 300 },
      }),
      id: 'front',
    });

    vi.advanceTimersByTime(50);
    expect(s.localScene.getEffectiveParentId('r1')).toBeNull();
    vi.advanceTimersByTime(50);
    expect(s.localScene.getEffectiveParentId('r1')).toBe('front');
    session.cancel('pointer-cancel');
  });

  it('keeps a frame label on its live top edge when dragging it out after nesting', async () => {
    const { drag, graph, context, localScene, canvasRect } = setup({
      withFrame: true,
      nodeType: 'frame',
      select: ['r1'],
    });
    const labels = new ContainerLabelPreparation(context);
    try {
      labels.read();
      press(drag, 'r1', 50, 50);
      drag.onPointerMove(pmove(500, 150), { x: 500, y: 150 }, canvasRect);
      vi.advanceTimersByTime(50);
      await drag.onPointerUp(pup());
      expect(graph.getNode('r1')!.parentId).toBe('f1');
      expect(labels.read().labels.map((label) => label.id)).not.toContain('r1');

      press(drag, 'r1', 500, 150);
      drag.onPointerMove(pmove(50, 350), { x: 50, y: 350 }, canvasRect);
      expect(localScene.getEffectiveParentId('r1')).toBeNull();
      expect(graph.getNode('r1')!.parentId).toBe('f1');
      // The held frame is at (10,310), before pointerup commits its new parent.
      const held = labels.read().labels.find((label) => label.id === 'r1');
      expect(held?.placement.anchor).toEqual({ x: 10, y: 310 });
      await drag.onPointerUp(pup());
      expect(
        labels.read().labels.find((label) => label.id === 'r1')?.placement
          .anchor,
      ).toEqual({ x: 10, y: 310 });
    } finally {
      labels.dispose();
    }
  });

  it('reuses the sample projection, waits for dwell, and commits the same reparented move', async () => {
    const { drag, localScene, graph, presence, canvasRect, rec } = setup({
      withFrame: true,
      select: ['r1'],
    });

    press(drag, 'r1', 50, 50);
    setInteractionCostRecording(true);
    beginInteractionOps();
    // Drag r1 well into the frame f1 (at 400..700, 0..300). Move r1's box so it
    // overlaps the frame past the threshold.
    drag.onPointerMove(pmove(500, 150), { x: 500, y: 150 }, canvasRect);
    const ops = drainInteractionOps();

    // The drag sample, source lookup and insertion-target walk share one
    // projected scene. Publishing the resulting preview intentionally builds
    // the second view after the sample may have changed the structure overlay.
    // Before this guard the sample paid for four projections in total.
    expect(ops.effectiveSceneGraph ?? 0).toBe(2);

    // Dwell scheduled but not yet fired: no reparent claim yet.
    expect(localScene.isReparented('r1')).toBe(false);

    vi.advanceTimersByTime(50);

    // Dwell fired → LocalScene reparent claim, graph parent unchanged.
    expect(localScene.isReparented('r1')).toBe(true);
    expect(localScene.getEffectiveParentId('r1')).toBe('f1');
    expect(graph.getNode('r1')!.parentId).toBeNull();

    // Presence x/y are WORLD (parent-agnostic: the body backends convert to their
    // own local frame; see NodeTransformOverride). The reparent into f1 is carried
    // by the LocalScene claim (asserted above), NOT by re-anchoring the override.
    const ov = presence.current!.overrides.get('r1')!;
    // grab cursor (50,50), node start world (10,10) → drag delta (450,100).
    // r1 target WORLD = (460,110): verbatim, no frame-origin subtraction.
    expect(ov.transform!.x).toBe(460);
    expect(ov.transform!.y).toBe(110);

    expect(await drag.finish(pup())).toEqual({
      kind: 'committed',
      operation: 'Move',
      rootIds: ['r1'],
    });
    expect(rec.commits).toEqual([{ label: 'Move' }]);
    expect(graph.getNode('r1')!.parentId).toBe('f1');
    expect(graph.getNode('r1')!.components.transform).toMatchObject({
      x: 60,
      y: 110,
    });
    expect(localScene.isEmpty()).toBe(true);
    expect(presence.current).toBeNull();
  });
});

describe('NodeDragInteraction: drag OUT of a frame to root', () => {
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
          ? { setGuides: vi.fn(), clearGuides: vi.fn(), getGuides: () => [] }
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

  it('previews a claim to root (null), no graph write, and commits the moveNode on up', async () => {
    const { graph, localScene, drag } = frameChildSetup();

    // Grab child at world center (350,50), drag far left to empty canvas (50,200).
    press(drag, 'child', 350, 50);
    drag.onPointerMove(pmove(50, 200), { x: 50, y: 200 }, RECT);

    // Leaving the frame is IMMEDIATE: claim to root, graph untouched.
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
          ? { setGuides: vi.fn(), clearGuides: vi.fn(), getGuides: () => [] }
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

describe('NodeDragInteraction: reorder in auto-layout via LocalScene', () => {
  it.each(['horizontal', 'vertical'] as const)(
    'keeps %s source flow order when an Alt-dragged Auto Layout selection was built in reverse',
    async (direction) => {
      const { drag, graph, localScene, canvasRect, context } = setup({
        autoLayout: true,
        select: ['c2', 'c1'],
      });
      const frame = graph.getNode('al')!;
      graph.updateComponent('al', 'children', {
        ...frame.components.children!,
        flexLayout: { ...frame.components.children!.flexLayout!, direction },
      });
      graph.updateComponent('al', 'transform', { height: 500 });
      materializeSceneGeometry(graph, ['al']);
      reconcileSpatialIndex(graph, context.spatialIndex, new Set(['__all__']));
      graph.updateComponent('c2', 'appearance', { opacity: 0.5 });
      const sourceIds = new Set(['c1', 'c2', 'c3']);
      const opacity = (id: string) =>
        localScene.getEffectiveNode(id)!.components.appearance.opacity;
      const start =
        direction === 'horizontal' ? { x: 150, y: 50 } : { x: 50, y: 150 };
      const first = { x: start.x + 10, y: start.y + 10 };
      const end =
        direction === 'horizontal' ? { x: 350, y: 60 } : { x: 60, y: 350 };
      press(drag, 'c2', start.x, start.y, {
        rootIds: ['c2', 'c1'],
        altKey: true,
      });
      drag.onPointerMove(
        pmove(first.x, first.y, { altKey: true }),
        first,
        canvasRect,
      );
      drag.onPointerMove(
        pmove(end.x, end.y, { altKey: true }),
        end,
        canvasRect,
      );
      const copies = localScene
        .getEffectiveChildIds('al')
        .filter((id) => !sourceIds.has(id));
      expect(copies.map(opacity)).toEqual([1, 0.5]);
      await drag.onPointerUp(pup());
      expect(
        graph
          .getChildIds('al')
          .filter((id) => !sourceIds.has(id))
          .map((id) => graph.getNode(id)!.components.appearance.opacity),
      ).toEqual([1, 0.5]);
      expect(graph.getChildIds('al').filter((id) => sourceIds.has(id))).toEqual(
        ['c1', 'c2', 'c3'],
      );
    },
  );

  it('reports each Alt-dragged copy and its original once the copies land', async () => {
    const { drag, graph, state, canvasRect } = setup({ select: ['r1'] });
    const rememberDuplicate = vi.fn();
    state.rememberDuplicate = rememberDuplicate;

    press(drag, 'r1', 50, 50, { altKey: true });
    drag.onPointerMove(
      pmove(60, 50, { altKey: true }),
      { x: 60, y: 50 },
      canvasRect,
    );
    drag.onPointerMove(
      pmove(250, 50, { altKey: true }),
      { x: 250, y: 50 },
      canvasRect,
    );
    expect(rememberDuplicate).not.toHaveBeenCalled();
    await drag.onPointerUp(pup());

    const copyId = graph.getRootIds().find((id) => id !== 'r1')!;
    expect(rememberDuplicate).toHaveBeenCalledExactlyOnceWith([
      { sourceId: 'r1', copyId },
    ]);
  });

  it('Alt-drag multi-selection commits the merged preview order', async () => {
    const { drag, localScene, graph, rec, canvasRect } = setup({
      autoLayout: true,
      select: ['c1', 'c2'],
    });
    // The state one Undo has to get back to (Undo itself is asserted in the
    // product's `surfaceOps` suite).
    const childrenBefore = [...graph.getChildIds('al')];
    expect(childrenBefore).toEqual(['c1', 'c2', 'c3']);

    press(drag, 'c1', 50, 50, { rootIds: ['c1', 'c2'], altKey: true });
    // The copies remain one ordered run while the pointer stays inside AL.
    drag.onPointerMove(
      pmove(60, 60, { altKey: true }),
      { x: 60, y: 60 },
      canvasRect,
    );
    drag.onPointerMove(
      pmove(350, 60, { altKey: true }),
      { x: 350, y: 60 },
      canvasRect,
    );

    const stagedIds = [...localScene.ghostIds()];
    expect(stagedIds).toHaveLength(2);
    const previewOrder = localScene
      .getEffectiveChildEntries('al')
      .map(({ id }) => id);
    expect(previewOrder.filter((id) => stagedIds.includes(id))).toEqual(
      stagedIds,
    );

    await drag.onPointerUp(pup());

    expect(graph.getChildIds('al')).toEqual(previewOrder);
    expect(rec.commits).toEqual([{ label: 'Duplicate' }]);
    // The originals kept identity, order and membership; the duplicate was added.
    expect(
      graph.getChildIds('al').filter((id) => childrenBefore.includes(id)),
    ).toEqual(childrenBefore);
    // ONE labeled entry for the whole gesture.
    expect(rec.commits).toHaveLength(1);
  });

  it('previews the drop order and displaced siblings together before committing that order', async () => {
    const { drag, presence, graph, context, canvasRect, localScene, rec } =
      setup({
        autoLayout: true,
        select: ['c1'],
      });

    // Advance 100px to pass the first slot boundary and stop before the second.
    press(drag, 'c1', 50, 50);
    drag.onPointerMove(pmove(150, 50), { x: 150, y: 50 }, canvasRect);

    expect(localScene.isReordered('c1')).toBe(true);
    expect(graph.getChildIds('al')).toEqual(['c1', 'c2', 'c3']);
    const previewOrder = [...localScene.getEffectiveChildIds('al')];
    expect(previewOrder).toEqual(['c2', 'c1', 'c3']);
    const ov = presence.current!.overrides;

    // The carried node and displaced sibling move. The sibling already
    // occupying its resolved slot keeps its existing body and needs no write.
    expect(ov.has('c1')).toBe(true);
    expect(ov.has('c2')).toBe(true);
    expect(ov.has('c3')).toBe(false);

    // Reflowed flow of the merged order [c2, c1, c3] (gap 10, no padding):
    //   c2 → local x 0, c1 → local x 110, c3 → local x 220.
    // The DISPLACED siblings sit at their resolved flow slots, opening a gap.
    expect(ov.get('c2')!.transform).toMatchObject({ x: 0, y: 0 });
    expect(
      drawnSceneRead(context).graph.getNode('c3')?.components.transform,
    ).toMatchObject({ x: 220, y: 0 });

    // The dragged node follows the cursor while its target slot starts at x=110.
    expect(ov.get('c1')!.transform!.x).toBe(100);
    expect(ov.get('c1')!.transform!.y).toBe(0);

    // Graph transforms untouched mid-drag.
    expect(graph.getNode('c2')!.components.transform.x).toBe(110);
    expect(graph.getNode('c3')!.components.transform.x).toBe(220);

    await drag.onPointerUp(pup());
    expect(graph.getChildIds('al')).toEqual(previewOrder);
    expect(rec.commits).toEqual([{ label: 'Move' }]);
    expect(localScene.isEmpty()).toBe(true);
    expect(presence.current).toBeNull();
  });
});

describe('NodeDragInteraction: single commit + cancel semantics', () => {
  it('batches every selected-node write into one graph transaction', async () => {
    const { drag, graph, canvasRect } = setup({
      second: true,
      select: ['r1', 'r2'],
    });
    const batchUpdate = vi.spyOn(graph, 'batchUpdate');

    press(drag, 'r1', 50, 50, { rootIds: ['r1', 'r2'] });
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    await drag.onPointerUp(pup());

    expect(batchUpdate).toHaveBeenCalledOnce();
  });

  it('settles a click and cancellation without writes before one atomic pointerup commit', async () => {
    const { drag, graph, presence, localScene, rec, canvasRect } = setup({
      select: ['r1'],
    });

    const expectUntouched = () => {
      expect(rec.commits).toEqual([]);
      expect(rec.commitEphemeralCount).toBe(0);
      expect(graph.getNode('r1')!.components.transform).toMatchObject({
        x: 10,
        y: 10,
      });
      expect(presence.current).toBeNull();
      expect(localScene.isEmpty()).toBe(true);
    };
    expect(press(drag, 'r1', 50, 50)).toBe(true);
    await drag.onPointerUp(pup());
    expectUntouched();

    expect(press(drag, 'r1', 50, 50)).toBe(true);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    expect(presence.current?.overrides.get('r1')?.transform).toMatchObject({
      x: 50,
      y: 40,
    });
    await drag.onPointerUp(pcancel());
    expectUntouched();

    expect(press(drag, 'r1', 50, 50)).toBe(true);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    expect(presence.current?.kind).toBe('drag');
    expect(presence.current?.overrides.get('r1')?.transform).toMatchObject({
      x: 50,
      y: 40,
    });
    expect(graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(rec.commits).toHaveLength(0);
    expect(rec.commitEphemeralCount).toBe(0);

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

  it('clears gesture state when the final document write fails', async () => {
    const { drag, state, presence, localScene, canvasRect } = setup({
      select: ['r1'],
    });
    state.commit = vi.fn(async () => {
      throw new Error('commit failed');
    });
    press(drag, 'r1', 50, 50);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);

    await expect(drag.onPointerUp(pup())).rejects.toThrow('commit failed');

    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });

  it('releases a no-change gesture even if releasing its document lock throws', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    session.sample(at(90, 80));
    session.sample(at(50, 50));
    expect(s.presence.current).not.toBeNull();
    s.state.tryReleaseLock = () => {
      throw new Error('lock release failed');
    };
    await expect(session.finish()).rejects.toThrow('lock release failed');
    expect(s.presence.current).toBeNull();
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.rec.commits).toHaveLength(0);
  });

  it('clears an active gesture when the interaction is destroyed', () => {
    const { drag, presence, localScene, canvasRect } = setup({
      select: ['r1'],
    });
    press(drag, 'r1', 50, 50);
    drag.onPointerMove(pmove(90, 80), { x: 90, y: 80 }, canvasRect);
    expect(presence.current).not.toBeNull();

    drag.destroy();

    expect(presence.current).toBeNull();
    expect(localScene.isEmpty()).toBe(true);
  });
});

describe('NodeDragInteraction: alt-duplicate', () => {
  it.each(['horizontal', 'vertical'] as const)(
    'preserves a duplicated %s Auto Layout frame and its child hierarchy',
    async (direction) => {
      const { drag, graph, localScene, canvasRect, context } = setup({
        autoLayout: true,
        select: ['al'],
      });
      const layout = {
        ...graph.getNode('al')!.components.children!.flexLayout!,
        direction,
      };
      graph.updateComponent('al', 'children', {
        clipContent: false,
        flexLayout: layout,
      });
      graph.updateComponent('c2', 'appearance', { opacity: 0.5 });
      materializeSceneGeometry(graph, ['al']);
      reconcileSpatialIndex(graph, context.spatialIndex, new Set(['__all__']));
      press(drag, 'al', 20, 20, { altKey: true });
      drag.onPointerMove(
        pmove(30, 30, { altKey: true }),
        { x: 30, y: 30 },
        canvasRect,
      );
      drag.onPointerMove(
        pmove(500, 300, { altKey: true }),
        { x: 500, y: 300 },
        canvasRect,
      );
      const copy = localScene
        .getEffectiveChildIds(null)
        .find((id) => id !== 'al')!;
      expect(copy).toBeDefined();
      const children = localScene.getEffectiveChildIds(copy);
      expect(children).toHaveLength(3);
      expect(
        children.map(
          (id) =>
            localScene.getEffectiveNode(id)!.components.appearance.opacity,
        ),
      ).toEqual([1, 0.5, 1]);
      expect(
        localScene.getEffectiveNode(copy)!.components.children!.flexLayout!
          .direction,
      ).toBe(direction);
      await drag.onPointerUp(pup());
      expect(graph.getChildIds(copy)).toEqual(children);
      expect(children.every((id) => graph.getNode(id)!.parentId === copy)).toBe(
        true,
      );
      expect(graph.getChildIds('al')).toEqual(['c1', 'c2', 'c3']);
      expect(
        graph.getNode(copy)!.components.children!.flexLayout!.direction,
      ).toBe(direction);
    },
  );

  it('preserves source sibling order when Alt-dragging a selection made in reverse order', async () => {
    const { drag, graph, localScene, canvasRect } = setup({
      second: true,
      select: ['r2', 'r1'],
    });
    graph.updateComponent('r2', 'transform', { width: 60 });
    const sourceIds = new Set(['r1', 'r2']);
    const widths = (ids: readonly string[]) =>
      ids.map(
        (id) => localScene.getEffectiveNode(id)!.components.transform.width,
      );
    expect(widths(graph.getChildIds(null))).toEqual([100, 60]);
    press(drag, 'r2', 250, 50, { rootIds: ['r2', 'r1'], altKey: true });
    drag.onPointerMove(
      pmove(260, 60, { altKey: true }),
      { x: 260, y: 60 },
      canvasRect,
    );
    drag.onPointerMove(
      pmove(300, 150, { altKey: true }),
      { x: 300, y: 150 },
      canvasRect,
    );
    const copies = localScene
      .getEffectiveChildIds(null)
      .filter((id) => !sourceIds.has(id));
    expect(widths(copies)).toEqual([100, 60]);
    await drag.onPointerUp(pup());
    expect(
      graph
        .getChildIds(null)
        .filter((id) => !sourceIds.has(id))
        .map((id) => graph.getNode(id)!.components.transform.width),
    ).toEqual([100, 60]);
  });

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
    // A copy returned to the press point lands on its source, which writes nothing.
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
    // Grabbed at (50,50) with the node at (10,10), a pointer at (90,90) carries
    // the copy to (50,50), exactly where a Move would put the source.
    expect(graph.getNode(copyId)?.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
    expect(localScene.isEmpty()).toBe(true);
  });
});

describe('NodeDragInteraction: snap feeds presence', () => {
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
 * The gesture as a SESSION, driven by full samples rather than DOM events:
 * the seam where threshold, lock, snap, dwell, reorder and commit are decided.
 */
const MOVE_MODIFIERS = normalizeCanvasModifiers(EMPTY_MODIFIERS);
const AXIS_LOCK_MODIFIERS = normalizeCanvasModifiers({
  ...EMPTY_MODIFIERS,
  shiftKey: true,
});

function startSession(
  s: Setup,
  primaryId: string,
  anchor: { x: number; y: number },
  rootIds?: readonly string[],
): CanvasNodeDragSession {
  s.ctx.insertionIndexGraph = s.graph;
  s.ctx.insertionIndexVersion = s.graph.getVersion();
  return startCanvasNodeDrag(s.ctx, {
    primaryId,
    rootIds: rootIds ?? [primaryId],
    anchorWorld: anchor,
  });
}

function at(x: number, y: number): DragSample {
  return { pointerWorld: { x, y }, modifiers: MOVE_MODIFIERS };
}

it('searches insertion targets only when at least one moving root can enter', () => {
  const s = setup({ componentSet: true, select: ['v1'] });
  const query = vi.spyOn(InsertionQueries, 'findCanvasInsertionTarget');
  try {
    for (const roots of [['v1'], ['v1', 'ordinary']]) {
      if (roots.length > 1) {
        s.graph.addNode({
          ...createNode('rect', {
            transform: { x: 300, y: 300, width: 20, height: 20 },
          }),
          id: 'ordinary',
        });
      }
      const session = startSession(s, 'v1', { x: 160, y: 120 }, roots);
      query.mockClear();
      try {
        session.sample(at(190, 150));
        session.sample(at(900, 700));
        if (roots.length > 1) expect(query).toHaveBeenCalled();
        else expect(query).not.toHaveBeenCalled();
        expect(s.localScene.getEffectiveParent('v1')).toBe('cs');
      } finally {
        session.cancel('pointer-cancel');
      }
      expect(s.presence.current).toBeNull();
      expect(s.localScene.isEmpty()).toBe(true);
    }
  } finally {
    query.mockRestore();
    s.drag.destroy();
    s.graph.destroy();
  }
});

describe('CanvasNodeDragSession: Move', () => {
  it.each([
    { picked: 'in stacking order', roots: ['a', 'b', 'c', 'd'] },
    { picked: 'in another order', roots: ['c', 'a', 'd', 'b'] },
  ])(
    'keeps layers stacked as they were across parents, picked $picked',
    async ({ roots }) => {
      const s = setup({ select: roots });
      const stack = ['a', 'b', 'c', 'd'];
      for (const [id, x] of [
        ['card', 1000],
        ['other', 3000],
      ] as const)
        s.graph.addNode({
          ...createNode('frame', {
            transform: { x, y: 0, width: 400, height: 400, rotation: 0 },
          }),
          id,
        });
      for (const [i, id] of stack.entries())
        s.graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 50 + i * 30, y: 50, width: 80, height: 80 },
            }),
            id,
          },
          'card',
        );
      const carried = (ids: readonly string[]) =>
        ids.filter((id) => stack.includes(id));
      const drag = async (from: number, to: number, parent: string | null) => {
        // The grabbed layer is neither the first nor the last of the stack.
        const session = startSession(s, 'c', { x: from + 120, y: 90 }, roots);
        session.sample(at(from + 130, 90));
        session.sample(at(to + 120, 90));
        await vi.waitFor(() => {
          session.sample(at(to + 120, 90));
          expect(s.localScene.getEffectiveParentId('c') ?? null).toBe(parent);
        });
        expect(carried(s.localScene.getEffectiveChildIds(parent))).toEqual(
          stack,
        );
        await session.finish();
        expect(carried(s.graph.getChildIds(parent))).toEqual(stack);
      };
      await drag(1000, 2000, null);
      await drag(2000, 3000, 'other');
      // A turned card carries what leaves it in a frame of its own.
      s.graph.updateComponent('other', 'transform', { rotation: 10 });
      const session = startSession(s, 'c', { x: 3120, y: 90 }, roots);
      session.sample(at(3130, 90));
      session.sample(at(1120, 90));
      await vi.waitFor(() => {
        session.sample(at(1120, 90));
        expect(s.localScene.getEffectiveParentId('c')).toBe('card');
      });
      await session.finish();
      expect(carried(s.graph.getChildIds('card'))).toEqual(stack);
    },
  );

  it.each([
    { mode: 'moved', roots: ['back', 'front', 'inner'] },
    { mode: 'moved', roots: ['inner', 'front', 'back'] },
    { mode: 'copied', roots: ['front', 'back', 'inner'] },
  ])(
    'keeps layers of several parents stacked as they lay: $roots $mode',
    async ({ mode, roots }) => {
      const s = setup({ select: roots });
      const box = (id: string, x: number, size: number, parent?: string) =>
        s.graph.addNode(
          {
            ...createNode(size > 100 ? 'frame' : 'rect', {
              transform: { x, y: 0, width: size, height: size, rotation: 0 },
            }),
            id,
            name: id,
          },
          parent,
        );
      box('card', 3000, 600);
      box('back', 1000, 80);
      box('holder', 1010, 200);
      box('inner', 10, 80, 'holder');
      box('front', 1040, 80);
      const to = {
        ...at(3130, 40),
        modifiers: mode === 'copied' ? DUPLICATE_MODIFIERS : MOVE_MODIFIERS,
      };
      const session = startSession(s, 'back', { x: 1005, y: 5 }, roots);
      session.sample({ ...to, pointerWorld: { x: 1015, y: 5 } });
      await vi.waitFor(() => {
        session.sample(to);
        expect(s.localScene.getEffectiveChildIds('card')).toHaveLength(3);
      });
      const names = (ids: readonly string[]) =>
        ids.map((id) =>
          (s.localScene.getEffectiveNode(id)?.name ?? '').replace(/ .*/, ''),
        );
      const stack = ['back', 'inner', 'front'];
      expect(names(s.localScene.getEffectiveChildIds('card'))).toEqual(stack);
      await session.finish();
      expect(names(s.graph.getChildIds('card'))).toEqual(stack);
    },
  );

  it('commits the final sample in one Move and releases the projection', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(at(60, 60));
    session.sample(at(90, 90));
    const outcome = await session.finish();

    expect(outcome).toEqual({
      kind: 'committed',
      operation: 'Move',
      rootIds: ['r1'],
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

  it('keeps projected-parent clicks with or without a twitch free of graph writes', async () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    const preview = s.localScene.forOwner(Symbol('external-layout'));
    preview.overrideNode('al', { transform: { x: 40 } });
    try {
      for (const twitch of [false, true]) {
        const session = startSession(s, 'c1', { x: 90, y: 50 });
        try {
          if (twitch) session.sample(at(90.5, 50.5));
          expect(await session.finish()).toEqual({ kind: 'click' });
          expect(s.rec.commits).toEqual([]);
          expect(s.graph.getNode('c1')!.components.transform).toMatchObject({
            x: 0,
            y: 0,
          });
          expect(
            s.localScene.getEffectiveNode('al')!.components.transform.x,
          ).toBe(40);
          expect(s.presence.current).toBeNull();
        } finally {
          session.cancel('pointer-cancel');
        }
      }
    } finally {
      preview.clear();
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('does not undo an external placement update when a press never starts dragging', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    s.graph.updateComponent('r1', 'transform', { x: 70 });
    expect(await session.finish()).toEqual({ kind: 'click' });
    expect(s.rec.commits).toEqual([]);
    expect(s.graph.getNode('r1')!.components.transform.x).toBe(70);
  });

  it('starts a real drag at the drawn placement when another owner projects the parent', async () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.updateComponent('c1', 'layoutChild', {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      participation: 'absolute',
    });
    const preview = s.localScene.forOwner(Symbol('external-layout'));
    preview.overrideNode('al', { transform: { x: 40 } });
    const session = startSession(s, 'c1', { x: 90, y: 50 });
    try {
      session.sample({
        pointerWorld: { x: 130, y: 90 },
        modifiers: normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        }),
      });
      expect(await session.finish()).toEqual({
        kind: 'committed',
        operation: 'Move',
        rootIds: ['c1'],
      });
      expect(s.graph.getNode('c1')!.components.transform).toMatchObject({
        x: 40,
        y: 40,
      });
      expect(s.localScene.getEffectiveNode('al')!.components.transform.x).toBe(
        40,
      );
    } finally {
      session.cancel('pointer-cancel');
      preview.clear();
    }
  });

  it('distinguishes no travel and a small twitch from crossing the threshold and returning', async () => {
    const s = setup({ select: ['r1'] });
    try {
      for (const [points, outcome] of [
        [[], 'click'],
        [[at(50.5, 50.5)], 'click'],
        [[at(90, 90), at(50, 50)], 'no-change'],
      ] as const) {
        const session = startSession(s, 'r1', { x: 50, y: 50 });
        try {
          for (const point of points) session.sample(point);
          expect(await session.finish()).toEqual({ kind: outcome });
          expect(s.rec.commits).toEqual([]);
          expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
            x: 10,
            y: 10,
          });
          expect(s.localScene.isEmpty()).toBe(true);
          expect(s.presence.current).toBeNull();
        } finally {
          session.cancel('pointer-cancel');
        }
      }
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('cancels a Move on pointer cancellation or blur without a graph write', async () => {
    const s = setup({ select: ['r1'] });
    try {
      for (const cause of ['pointer-cancel', 'window-blur'] as const) {
        const session = startSession(s, 'r1', { x: 50, y: 50 });
        session.sample(at(90, 90));
        expect(s.presence.current).not.toBeNull();
        session.cancel(cause);
        expect(await session.finish(), cause).toEqual({
          kind: 'cancelled',
          reason: cause,
        });

        expect(s.rec.commits, cause).toEqual([]);
        expect(
          s.graph.getNode('r1')!.components.transform,
          cause,
        ).toMatchObject({
          x: 10,
          y: 10,
        });
        expect(s.localScene.isEmpty(), cause).toBe(true);
        expect(s.presence.current, cause).toBeNull();
      }
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('commits once for repeated terminals and for an isolated Move with late samples', async () => {
    const s = setup({ select: ['r1'] });
    try {
      const session = startSession(s, 'r1', { x: 50, y: 50 });
      session.sample(at(90, 90));
      const first = session.finish();
      const second = session.finish();
      expect(second).toBe(first);
      await first;

      session.cancel('pointer-cancel');
      expect(await session.finish()).toEqual({
        kind: 'committed',
        operation: 'Move',
        rootIds: ['r1'],
      });
      expect(s.rec.commits).toEqual([{ label: 'Move' }]);
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 50,
        y: 50,
      });
      expect(s.presence.current).toBeNull();

      // A fresh Move with only one terminal must also ignore any late sample.
      s.graph.updateComponent('r1', 'transform', { x: 10, y: 10 });
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 10,
        y: 10,
      });
      s.rec.commits.length = 0;
      reconcileSpatialIndex(s.graph, s.ctx.spatialIndex, new Set(['__all__']));
      const next = startSession(s, 'r1', { x: 50, y: 50 });
      next.sample(at(90, 90));
      await next.finish();
      next.sample(at(300, 300));

      expect(s.rec.commits).toEqual([{ label: 'Move' }]);
      expect(s.graph.getNode('r1')!.components.transform).toMatchObject({
        x: 50,
        y: 50,
      });
      expect(s.presence.current).toBeNull();
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('publishes one bounded translation for a rigid multi-drag and releases it on finish', async () => {
    const s = setup({ second: true, select: ['r1', 'r2'] });
    s.ctx.insertionIndexGraph = s.graph;
    s.ctx.insertionIndexVersion = s.graph.getVersion();
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);

    session.sample(at(70, 70));
    const translation = s.presence.current?.rigidTranslation;
    expect(translation?.sourceGraph).toBe(s.graph);
    expect(translation).toMatchObject({
      sourceVersion: s.graph.getVersion(),
      dx: 20,
      dy: 20,
    });
    expect(translation?.nodeIds).toEqual(new Set(['r1', 'r2']));

    await session.finish();
    expect(s.presence.current).toBeNull();
  });

  it('stops using prepared translation after committed appearance and placement changes', () => {
    const s = setup({ second: true, select: ['r1', 'r2'] });
    const roots = ['r1', 'r2'];
    try {
      const staleAtFirstSample = startSession(s, 'r1', { x: 50, y: 50 }, roots);
      try {
        s.graph.updateComponent('r2', 'appearance', { opacity: 0.8 });
        staleAtFirstSample.sample(at(70, 70));
        const presence = s.presence.current!;
        expect(presence.overrides.get('r2')?.transform).toMatchObject({
          x: 220,
          y: 30,
        });
        expect(presence.rigidTranslation).toBeUndefined();
      } finally {
        staleAtFirstSample.cancel('pointer-cancel');
      }
      expect(s.presence.current).toBeNull();
      expect(s.localScene.isEmpty()).toBe(true);
      s.graph.updateComponent('r2', 'appearance', { opacity: 1 });
      reconcileSpatialIndex(s.graph, s.ctx.spatialIndex, new Set(['__all__']));

      const prepared = startSession(s, 'r1', { x: 50, y: 50 }, roots);
      try {
        prepared.sample(at(70, 70));
        const previous = s.presence.current!;
        expect(previous.rigidTranslation).toBeDefined();
        expect(previous.overrides.get('r2')!.transform!.width).toBe(100);
        s.graph.updateComponent('r2', 'transform', { width: 123 });
        prepared.sample(at(90, 90));
        expect(s.presence.current!.overrides.get('r2')!.transform!.width).toBe(
          123,
        );
        expect(s.presence.current!.rigidTranslation).toBeUndefined();
        expect(previous.overrides.get('r2')!.transform!.width).toBe(100);
      } finally {
        prepared.cancel('pointer-cancel');
      }
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('reads later local projections and starts the next gesture without mutating retained snapshots', () => {
    const s = setup({ second: true, select: ['r1', 'r2'] });
    try {
      const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
      session.sample(at(70, 70));
      const previous = s.presence.current!;
      const transform = s.graph.getNode('r2')!.components.transform;
      const overlay = s.localScene.forOwner(Symbol('other-preview'));
      overlay.overrideNode('r2', { transform: { ...transform, width: 123 } });
      session.sample(at(90, 90));
      expect(s.presence.current!.overrides.get('r2')!.transform!.width).toBe(
        123,
      );
      expect(previous.overrides.get('r2')!.transform!.width).toBe(
        transform.width,
      );
      session.cancel('pointer-cancel');
      overlay.clear();
      expect(s.localScene.isEmpty()).toBe(true);
      expect(s.presence.current).toBeNull();
      expect(s.graph.getNode('r2')!.components.transform.width).toBe(100);

      const first = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
      first.sample(at(70, 70));
      const retained = s.presence.current!;
      first.cancel('pointer-cancel');
      expect(s.presence.current).toBeNull();
      s.graph.updateComponent('r2', 'transform', { width: 123 });
      const second = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
      second.sample(at(90, 90));
      expect(s.presence.current!.overrides.get('r2')!.transform!.width).toBe(
        123,
      );
      expect(retained.overrides.get('r2')!.transform!.x).toBe(220);
      expect(retained.rigidTranslation!.nodeIds).toEqual(new Set(['r1', 'r2']));
      second.cancel('pointer-cancel');
      expect(s.presence.current).toBeNull();
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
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
 * Option is a MODE that can toggle any number of times within one press; the
 * release writes whichever mode is visible. Both modes measure from the same
 * press, and the copies are prepared once.
 */
const DUPLICATE_KEYS = { ...EMPTY_MODIFIERS, altKey: true };
const DUPLICATE_MODIFIERS = normalizeCanvasModifiers(DUPLICATE_KEYS);
/** PHYSICAL Control: the snap bypass, on every platform. */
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

describe('CanvasNodeDragSession: Option is a live, bidirectional Duplicate mode', () => {
  /**
   * One pointer position per step, all distinct, so a re-anchored mode switch
   * would show up as a target off the pointer.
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

      // Grabbed at (50,50) with the element at (10,10): in either mode the target
      // trails the pointer by exactly 40 on each axis.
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

    // Identical result ids across Duplicate frames: the forest was prepared once.
    for (const frame of duplicateFrames.slice(1)) {
      expect(frame).toEqual(duplicateFrames[0]);
    }

    const landing = POSITIONS[modes.length - 1]!;
    const outcome = await session.finish();

    // ONE history entry, labeled by the mode that was visible at the release.
    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: final,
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
   * The mode follows the key with no pointer move. Goes through
   * `NodeDragInteraction`, whose window subscription re-samples the unchanged
   * pointer position.
   */
  it('flips mode from the key alone, with no pointer movement and no jump', async () => {
    const s = setup({ select: ['r1'] });
    // Grab r1 (at 10,10) at (50,50): the carried element trails by 40 forever.
    press(s.drag, 'r1', 50, 50);
    // The last pointer event; everything below is keyboard only.
    s.drag.onPointerMove(pmove(140, 140), { x: 140, y: 140 }, s.canvasRect);

    expect(ghostIdsOf(s)).toEqual([]);
    expect(s.presence.current!.overrides.get('r1')!.transform).toMatchObject({
      x: 100,
      y: 100,
    });

    // Option DOWN: no pointermove accompanies it.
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
    expect(s.cursorManager.setTemporary).toHaveBeenCalledWith(DUPLICATE_CURSOR);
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

    // Option UP, no pointermove. `altKey` is already false on a keyup, so the
    // adapter keys on the physical KEY.
    s.fireKeyup({
      key: 'Alt',
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    });

    expect(ghostIdsOf(s)).toEqual([]);
    expect(s.cursorManager.resetTemporary).toHaveBeenCalledOnce();
    // The ORIGINAL is back, at that same position: no jump either way.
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
    // One preparation reused across both presses: a second would mint a fresh id.
    expect(secondCopyId).toBe(copyId);

    await s.drag.finish(pup());

    expect(s.cursorManager.setTemporary).toHaveBeenCalledTimes(2);
    expect(s.cursorManager.resetTemporary).toHaveBeenCalledTimes(2);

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
    // An Option CLICK leaves no copy: the mode needs the gesture to be a drag.
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 50.5, 50.5));

    expect(s.cursorManager.setTemporary).not.toHaveBeenCalled();

    expect(ghostIdsOf(s)).toEqual([]);
    expect(s.selectedIds).toEqual(new Set(['r1']));

    const outcome = await session.finish();

    expect(outcome).toEqual({ kind: 'click' });
    expect(s.graph.getAllNodes().size).toBe(1);
  });

  it('writes the selection on mode changes, never on an ordinary Move sample', () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      session.sample(at(90, 90));
      session.sample(at(140, 140));
      expect(s.state.select).not.toHaveBeenCalled();

      session.sample(inMode('Duplicate', 100, 100));
      const [copyId] = ghostIdsOf(s);
      expect(s.selectedIds).toEqual(new Set([copyId]));
      session.sample(inMode('Duplicate', 110, 110));
      session.sample(inMode('Move', 120, 120));
      expect(s.selectedIds).toEqual(new Set(['r1']));
      expect(s.state.select).toHaveBeenCalledTimes(2);
    } finally {
      session.cancel('pointer-cancel');
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('snaps Duplicate to its source but excludes the moving source from Move snapping', () => {
    const s = setup({ select: ['r1'] });
    const before = snapshotGraph(s);
    try {
      for (const [mode, x] of [
        ['Move', 107],
        ['Duplicate', 110],
      ] as const) {
        const session = startSession(s, 'r1', { x: 50, y: 50 });
        try {
          // The carried left edge reaches x=107, within 3px of the source's right edge.
          session.sample(inMode(mode, 147, 50));
          const ghosts = ghostIdsOf(s);
          expect(ghosts, mode).toHaveLength(mode === 'Duplicate' ? 1 : 0);
          const carried = mode === 'Duplicate' ? ghosts[0]! : 'r1';
          expect(
            s.presence.current!.overrides.get(carried)!.transform!.x,
            mode,
          ).toBe(x);
          expect(s.graph.getNode('r1')!.components.transform.x).toBe(10);
        } finally {
          session.cancel('pointer-cancel');
        }
        expect(snapshotGraph(s), mode).toEqual(before);
        expect(s.localScene.isEmpty(), mode).toBe(true);
        expect(s.presence.current, mode).toBeNull();
        expect(s.selectedIds, mode).toEqual(new Set(['r1']));
      }
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

  it('snaps Duplicate to a sibling and bypasses snapping with physical Control in either mode', () => {
    const s = setup({ second: true, select: ['r1'] });
    const before = snapshotGraph(s);
    try {
      for (const [mode, modifiers, expectedX] of [
        ['Duplicate', DUPLICATE_MODIFIERS, 200],
        ['Move', SNAP_BYPASS_MODIFIERS, 197],
        ['Duplicate', DUPLICATE_AND_BYPASS_MODIFIERS, 197],
      ] as const) {
        const session = startSession(s, 'r1', { x: 50, y: 50 });
        try {
          session.sample({ pointerWorld: { x: 237, y: 50 }, modifiers });
          const ghosts = ghostIdsOf(s);
          const isDuplicate = mode === 'Duplicate';
          expect(ghosts).toHaveLength(isDuplicate ? 1 : 0);
          const carried = isDuplicate ? ghosts[0]! : 'r1';
          expect(
            s.presence.current!.overrides.get(carried)!.transform!.x,
            mode,
          ).toBe(expectedX);
          expect(s.graph.getNode('r1')!.components.transform.x).toBe(10);
        } finally {
          session.cancel('pointer-cancel');
        }
        expect(snapshotGraph(s)).toEqual(before);
        expect(s.localScene.isEmpty()).toBe(true);
        expect(s.presence.current).toBeNull();
        expect(s.selectedIds).toEqual(new Set(['r1']));
      }
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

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
    // (+40,+40) would put the copies at 50 and 240; the carried box 50…340 has its
    // centre 5 from r2's left edge at 200, so one +5 snap moves both, keeping
    // the 190 spacing.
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

  it('refuses the same illegal container for Move and Duplicate', () => {
    vi.useFakeTimers();
    try {
      const s = setup({ withFrame: true, nodeType: 'section', select: ['r1'] });
      try {
        const before = snapshotGraph(s);
        // A section may only live inside another section.
        for (const mode of ['Move', 'Duplicate'] as const) {
          const session = startSession(s, 'r1', { x: 50, y: 50 });
          try {
            session.sample(inMode(mode, 500, 150));
            vi.advanceTimersByTime(50);
            const ghostIds = ghostIdsOf(s);
            expect(ghostIds, mode).toHaveLength(mode === 'Duplicate' ? 1 : 0);
            const carried = mode === 'Duplicate' ? ghostIds[0]! : 'r1';
            expect(s.localScene.getEffectiveParentId(carried), mode).toBeNull();
          } finally {
            session.cancel('pointer-cancel');
          }
          expect(snapshotGraph(s), mode).toEqual(before);
          expect(s.localScene.isEmpty(), mode).toBe(true);
          expect(s.presence.current, mode).toBeNull();
        }
      } finally {
        s.drag.destroy();
        s.graph.destroy();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * WHAT a copy is and WHERE it may land, asked through the gesture: proves the
 * drag consults `prepareDuplicateForest` and `canAcceptChild`.
 */
describe('CanvasNodeDragSession: Duplicate semantics and placement legality', () => {
  it.each([
    [1, false],
    [2, false],
    [1, true],
    [2, true],
  ])(
    'fits %i variants throughout a drag and commit=%s',
    async (count, commit) => {
      const s = setup({ componentSet: true, select: ['v1'] });
      if (count === 2)
        s.graph.addNode(
          {
            ...createNode('frame', {
              transform: {
                x: 130,
                y: 20,
                width: 100,
                height: 100,
                rotation: 0,
              },
              componentVariant: { coordinates: {} },
            }),
            id: 'v2',
          },
          'cs',
        );
      materializeSceneGeometry(s.graph, ['cs']);
      const geometry = new SceneGeometrySystem();
      geometry.init(s.ctx);
      geometry.update();
      const initial = drawnSceneRead(s.ctx);
      const originalSet = getNodeRotatedVisualBounds(initial.graph, 'cs');
      const version = s.graph.getVersion();
      const session = startSession(s, 'v1', { x: 150, y: 100 });
      const samples = [
        {
          pointer: { x: 510, y: 300 },
          variant: { x: 470, y: 270 },
          set: { x: 210, y: 50, width: 380, height: 340 },
        },
        {
          pointer: { x: 390, y: 100 },
          variant: { x: 350, y: 70 },
          set: { x: 210, y: 50, width: 260, height: 140 },
        },
        {
          pointer: { x: 150, y: 100 },
          variant: { x: 110, y: 70 },
          set: originalSet,
        },
        {
          pointer: { x: 510, y: 300 },
          variant: { x: 470, y: 270 },
          set: { x: 210, y: 50, width: 380, height: 340 },
        },
      ];
      try {
        for (const { pointer, variant, set } of samples) {
          session.sample(inMode('Move', pointer.x, pointer.y));
          geometry.update();
          const read = drawnSceneRead(s.ctx);
          expect(getNodeRotatedVisualBounds(read.graph, 'v1')).toEqual({
            ...variant,
            width: 100,
            height: 100,
          });
          expect(getNodeRotatedVisualBounds(read.graph, 'cs')).toEqual(
            count === 1 ? { ...variant, width: 100, height: 100 } : set,
          );
          if (count === 2)
            expect(getNodeRotatedVisualBounds(read.graph, 'v2')).toEqual({
              x: 230,
              y: 70,
              width: 100,
              height: 100,
            });
          expect(s.graph.getVersion()).toBe(version);
        }
        if (commit) await session.finish();
        else session.cancel('pointer-cancel');
        geometry.update();
        const settled = drawnSceneRead(s.ctx);
        expect(getNodeRotatedVisualBounds(settled.graph, 'v1')).toMatchObject(
          commit ? { x: 470, y: 270 } : { x: 110, y: 70 },
        );
        expect(getNodeRotatedVisualBounds(settled.graph, 'cs')).toEqual(
          commit
            ? count === 1
              ? { x: 470, y: 270, width: 100, height: 100 }
              : { x: 210, y: 50, width: 380, height: 340 }
            : originalSet,
        );
        expect(s.presence.current).toBeNull();
      } finally {
        session.cancel('reset');
        geometry.destroy();
        s.drag.destroy();
        s.graph.destroy();
      }
    },
  );

  it('keeps a moved variant in its set beyond the old set bounds, in preview and on release', async () => {
    const s = setup({ componentSet: true, select: ['v1'] });
    const second = {
      ...createNode('frame', {
        transform: { x: 130, y: 20, width: 100, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'v2',
    };
    s.graph.addNode(second, 'cs');
    const session = startSession(s, 'v1', { x: 150, y: 100 });

    session.sample(inMode('Move', 510, 300));
    expect(s.localScene.getEffectiveParentId('v1')).toBe('cs');
    const outcome = await session.finish();

    expect(outcome).toMatchObject({ kind: 'committed', operation: 'Move' });
    expect(s.graph.getNode('v1')!.parentId).toBe('cs');
    expect(s.graph.getNode('v1')!.components.componentVariant).toBeDefined();
    expect(s.graph.getChildIds('cs')).toEqual(['v1', 'v2']);
  });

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
    // NOT a second main component: no variant marker.
    expect(copy.components.componentVariant).toBeUndefined();
    expect(copy.components.componentSet).toBeUndefined();
    // NOT a deep clone: the variant's child was not copied.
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
   * A normal instance never gains a duplicated child. The source already sits
   * under an `instance` (constructible, since `canAcceptChild` is advisory), so
   * the copy defaults to a parent that must refuse it.
   */
  it('lands a copy beside a read-only instance rather than inside it', async () => {
    const s = setup({ insideInstance: true, select: ['r1'] });
    // The gesture stays inside the instance's 300×300 box, so only the rule keeps
    // the copy out.
    const session = startSession(s, 'r1', { x: 50, y: 50 });

    session.sample(inMode('Duplicate', 90, 90));
    const outcome = await session.finish();

    expect(outcome).toMatchObject({
      kind: 'committed',
      operation: 'Duplicate',
    });
    const copyId = (outcome as { rootIds: readonly string[] }).rootIds[0]!;

    // The instance's children are unchanged.
    expect(s.graph.getChildIds('inst')).toEqual(['r1', 'r2']);
    // The insertion target never offers the instance, so the copy falls out
    // to the page root.
    expect(s.graph.getNode(copyId)!.parentId).toBeNull();
    expect(s.graph.getRootIds()).toEqual(['inst', copyId]);
  });

  it('refuses the atomic duplicate if a destination becomes read-only before release', async () => {
    vi.useFakeTimers();
    try {
      const s = setup({ withFrame: true, second: true, select: ['r1', 'r2'] });
      const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
      session.sample(inMode('Duplicate', 500, 150));
      vi.advanceTimersByTime(50);
      expect(ghostIdsOf(s)).toHaveLength(2);
      s.graph.updateComponent('f1', 'instance', {
        componentSetId: 'external',
        variantId: 'variant',
      });
      const before = snapshotGraph(s);
      const outcome = await session.finish();
      expect(outcome).toMatchObject({
        kind: 'failed',
        reason: 'illegal-destination',
      });
      expect(s.rec.commits).toEqual([]);
      expect(snapshotGraph(s)).toEqual(before);
      expect(s.localScene.isEmpty()).toBe(true);
      expect(s.presence.current).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CanvasNodeDragSession: a Duplicate that never lands', () => {
  const CAUSES = [
    'pointer-cancel',
    'lost-capture',
    'window-blur',
    'page-hidden',
    'context-changed',
    'reset',
    'destroy',
  ] as const;

  it('leaves the document, overlay, presence and selection unchanged after each Duplicate cancellation', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const before = snapshotGraph(s);
    try {
      for (const cause of CAUSES) {
        const session = startSession(s, 'r1', { x: 50, y: 50 });
        session.sample(inMode('Duplicate', 90, 90));
        expect(ghostIdsOf(s), cause).toHaveLength(1);

        session.cancel(cause);
        expect(await session.finish(), cause).toEqual({
          kind: 'cancelled',
          reason: cause,
        });

        expect(snapshotGraph(s), cause).toEqual(before);
        expect(s.localScene.isEmpty(), cause).toBe(true);
        expect(s.presence.current, cause).toBeNull();
        expect(s.selectedIds, cause).toEqual(new Set(['r1']));
        expect(s.rec.commits, cause).toEqual([]);
      }
    } finally {
      s.drag.destroy();
      s.graph.destroy();
    }
  });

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

  it('rejects Duplicate after page or graph changes and when the source ceases to exist', async () => {
    const s = setup({ second: true, select: ['r1'] });
    const before = snapshotGraph(s);
    const elsewhere = createStandaloneSceneGraph();
    const getGraph = s.state.getGraph;
    const getActivePageId = s.state.getActivePageId;
    try {
      for (const reason of [
        'page-changed',
        'graph-changed',
        'missing-source',
      ] as const) {
        const session = startSession(s, 'r1', { x: 50, y: 50 });
        try {
          session.sample(inMode('Duplicate', 90, 90));
          expect(ghostIdsOf(s)).toHaveLength(1);
          if (reason === 'page-changed')
            s.state.getActivePageId = () => 'page-2';
          else if (reason === 'graph-changed')
            s.state.getGraph = () => elsewhere;
          else s.graph.removeNode('r1');

          expect(await session.finish(), reason).toEqual({
            kind: 'failed',
            reason,
          });
          expect(s.rec.commits, reason).toEqual([]);
          const expected =
            reason === 'missing-source'
              ? new Map([['r2', before.get('r2')]])
              : before;
          expect(snapshotGraph(s), reason).toEqual(expected);
          expect(elsewhere.getAllNodes().size, reason).toBe(0);
          expect(s.localScene.isEmpty(), reason).toBe(true);
          expect(s.presence.current, reason).toBeNull();
          expect(s.selectedIds, reason).toEqual(
            new Set(reason === 'missing-source' ? [] : ['r1']),
          );
        } finally {
          session.cancel('pointer-cancel');
          s.state.getGraph = getGraph;
          s.state.getActivePageId = getActivePageId;
        }
      }
    } finally {
      elsewhere.destroy();
      s.drag.destroy();
      s.graph.destroy();
    }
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

describe('drag preview precision', () => {
  it.each([null, 'plain-frame'] as const)(
    'previews the whole-pixel position the commit writes (parent: %s)',
    async (parent) => {
      const s = setup({ select: ['r1'] });
      if (parent) {
        s.graph.addNode({
          ...createNode('frame', {
            transform: { x: 500, y: 300, width: 400, height: 400 },
          }),
          id: parent,
        });
        s.graph.moveNode('r1', parent);
        s.ctx.spatialIndex.clear();
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        s.ctx.worldTransformCache.clear();
      }
      const start = getWorldTransform(s.graph, 'r1');
      const session = startSession(s, 'r1', { x: start.x, y: start.y });
      try {
        // Snapping bypassed, so nothing but the write decides the precision.
        session.sample({
          pointerWorld: { x: start.x + 30.37, y: start.y + 12.81 },
          modifiers: normalizeCanvasModifiers({
            ...EMPTY_MODIFIERS,
            ctrlKey: true,
          }),
        });
        const preview = {
          ...s.presence.current!.overrides.get('r1')!.transform!,
        };
        expect(await session.finish()).toMatchObject({ kind: 'committed' });
        const world = getWorldTransform(s.graph, 'r1');
        expect({ x: preview.x, y: preview.y }).toEqual({
          x: world.x,
          y: world.y,
        });
        expect(
          Number.isInteger(s.graph.getNode('r1')!.components.transform.x),
        ).toBe(true);
      } finally {
        session.cancel('pointer-cancel');
        s.graph.destroy();
      }
    },
  );
});

describe('root normalized-local no-op guard', () => {
  it('does not commit an already canonical root pose when held world Y has a two-ulp residual', async () => {
    const s = setup({ select: ['r1'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      session.sample({
        pointerWorld: { x: 4350, y: 4350.000000000002 },
        modifiers: normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        }),
      });
      const override = s.presence.current!.overrides.get('r1')!.transform!;
      // The preview already shows the whole-pixel pose the commit would write.
      expect(override.y).toBe(4310);
      // Genuine canonical checkpoint through the ordinary scene writer, while
      // keeping this real Canvas live session and its frozen pointer anchor.
      s.graph.updateComponent('r1', 'transform', {
        x: override.x,
        y: override.y,
      });
      const exact = s.graph.getNode('r1')!.components.transform;
      expect(exact.y).toBe(Math.round(override.y!));
      const outcome = await session.finish();
      expect(outcome).toEqual({ kind: 'no-change' });
      expect(s.rec.commits).toEqual([]);
      expect(s.graph.getNode('r1')!.components.transform).toBe(exact);
      expect(s.presence.current).toBeNull();
    } finally {
      session.cancel('pointer-cancel');
      s.graph.destroy();
    }
  });
  it('retains a real subpixel move for exact line geometry rather than rounding every root', async () => {
    const s = setup({ select: ['r1'] });
    s.graph.removeNode('r1');
    s.graph.addNode({
      ...createNode('line', {
        transform: { x: 10, y: 10, width: 100, height: 0 },
      }),
      id: 'r1',
    });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      session.sample({
        pointerWorld: { x: 90.137, y: 90.211 },
        modifiers: normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        }),
      });
      const expected = {
        ...s.presence.current!.overrides.get('r1')!.transform!,
      };
      expect(expected.x).not.toBe(Math.round(expected.x!));
      expect(expected.y).not.toBe(Math.round(expected.y!));
      const result = await session.finish();
      expect(result.kind).toBe('committed');
      expect(s.rec.commits).toEqual([{ label: 'Move' }]);
      const transform = s.graph.getNode('r1')!.components.transform;
      expect(transform.x).toBe(expected.x);
      expect(transform.y).toBe(expected.y);
    } finally {
      session.cancel('pointer-cancel');
      s.graph.destroy();
    }
  });
});

import * as NoopNativeY from 'yjs';
import { SceneGraph as NoopNativeSceneGraph } from '@repo/engine/scene';

it.each([0, -0])(
  'root canonical signed zero %s produces no changed transaction, Yjs update or native Undo entry',
  async (canonicalZero) => {
    const s = setup({ select: ['r1'] });
    s.graph.destroy();
    const doc = new NoopNativeY.Doc(),
      nodes = doc.getMap<NoopNativeY.Map<unknown>>('nodes'),
      origin = { kind: 'noop-test' };
    const graph = new NoopNativeSceneGraph(doc, nodes, origin);
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 10, y: 10, width: 100, height: 100 },
      }),
      id: 'r1',
    });
    s.graph = graph;
    s.state = makeProvider(graph, s.selectedIds, s.rec);
    s.ctx.state = s.state;
    s.localScene = new LocalScene(graph);
    s.ctx.localScene = s.localScene;
    s.ctx.spatialIndex.clear();
    reconcileSpatialIndex(graph, s.ctx.spatialIndex, new Set(['__all__']));
    s.ctx.worldTransformCache.clear();
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    let manager: NoopNativeY.UndoManager | undefined;
    try {
      session.sample({
        pointerWorld: { x: 40, y: 50 },
        modifiers: normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        }),
      });
      // Canonicalcheckpoint with exact negative/positive zero through ordinary writer.
      graph.updateComponent('r1', 'transform', { x: canonicalZero, y: 10 });
      expect(
        Object.is(nodes.get('r1')!.get('transform:x'), canonicalZero),
      ).toBe(true);
      manager = new NoopNativeY.UndoManager(nodes, {
        trackedOrigins: new Set([origin]),
        captureTimeout: 0,
      });
      const updates: Uint8Array[] = [],
        changedTransactions: number[] = [];
      doc.on('update', (update) => updates.push(update));
      doc.on('afterTransaction', (transaction) => {
        if (transaction.changed.size > 0)
          changedTransactions.push(transaction.changed.size);
      });
      const beforeVector = NoopNativeY.encodeStateVector(doc);
      expect(await session.finish()).toEqual({ kind: 'no-change' });
      expect(s.rec.commits).toEqual([]);
      expect(updates).toEqual([]);
      expect(changedTransactions).toEqual([]);
      expect(manager.undoStack).toHaveLength(0);
      expect(NoopNativeY.encodeStateVector(doc)).toEqual(beforeVector);
      expect(
        Object.is(nodes.get('r1')!.get('transform:x'), canonicalZero),
      ).toBe(true);
    } finally {
      session.cancel('pointer-cancel');
      manager?.destroy();
      graph.destroy();
      doc.destroy();
    }
  },
);

it.each([false, true])(
  'preserves a click-created fractional root at exact world target (travelled=%s) with0TX/update/nativeUndo',
  async (travelled) => {
    const s = setup({ select: ['r1'] });
    s.graph.destroy();
    const doc = new NoopNativeY.Doc(),
      nodes = doc.getMap<NoopNativeY.Map<unknown>>('nodes'),
      origin = { kind: 'fractional-noop' };
    const graph = new NoopNativeSceneGraph(doc, nodes, origin),
      node = createNode('rect');
    node.id = 'r1';
    node.components.transform = {
      ...node.components.transform,
      x: 10.25,
      y: 20.75,
      width: 100.4,
      height: 50.6,
    };
    graph.addNode(node, null, undefined, { preserveFractionalPosition: true });
    expect(graph.getNode('r1')!.components.transform).toMatchObject({
      x: 10.25,
      y: 20.75,
      width: 100,
      height: 51,
    });
    s.graph = graph;
    s.state = makeProvider(graph, s.selectedIds, s.rec);
    s.ctx.state = s.state;
    s.localScene = new LocalScene(graph);
    s.ctx.localScene = s.localScene;
    s.ctx.spatialIndex.clear();
    reconcileSpatialIndex(graph, s.ctx.spatialIndex, new Set(['__all__']));
    s.ctx.worldTransformCache.clear();
    const manager = new NoopNativeY.UndoManager(nodes, {
        trackedOrigins: new Set([origin]),
        captureTimeout: 0,
      }),
      updates: Uint8Array[] = [],
      changedTransactions: number[] = [];
    doc.on('update', (update) => updates.push(update));
    doc.on('afterTransaction', (transaction) => {
      if (transaction.changed.size > 0)
        changedTransactions.push(transaction.changed.size);
    });
    const vector = NoopNativeY.encodeStateVector(doc),
      session = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      if (travelled) {
        const modifiers = normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        });
        session.sample({ pointerWorld: { x: 90, y: 90 }, modifiers });
        session.sample({ pointerWorld: { x: 50, y: 50 }, modifiers });
      }
      expect(await session.finish()).toEqual({
        kind: travelled ? 'no-change' : 'click',
      });
      expect(s.rec.commits).toEqual([]);
      expect(updates).toEqual([]);
      expect(changedTransactions).toEqual([]);
      expect(manager.undoStack).toHaveLength(0);
      expect(NoopNativeY.encodeStateVector(doc)).toEqual(vector);
      expect(Object.is(nodes.get('r1')!.get('transform:x'), 10.25)).toBe(true);
      expect(Object.is(nodes.get('r1')!.get('transform:y'), 20.75)).toBe(true);
      expect(s.presence.current).toBeNull();
    } finally {
      session.cancel('pointer-cancel');
      manager.destroy();
      graph.destroy();
      doc.destroy();
    }
  },
);

describe('Move readout while the spatial index is behind the canonical scene', () => {
  function fixture() {
    const s = setup({
      second: true,
      withFrame: true,
      select: ['r1', 'r2', 'f1'],
    });
    const indexedVersion = s.graph.getVersion();
    s.graph.removeNode('r2');
    s.graph.addNode(
      {
        ...createNode('line', {
          transform: { x: 200.25, y: 10.25, width: 40, height: 5 },
        }),
        id: 'r2',
      },
      null,
      undefined,
      { preserveFractionalPosition: true },
    );
    s.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 2, y: 3, width: 5, height: 6 },
        }),
        id: 'carried-child',
      },
      'f1',
    );
    // A real canonical edit occurred since the last index reconciliation.
    return { s, indexedVersion };
  }

  function startReadout(s: Setup, indexedVersion: number) {
    s.ctx.insertionIndexGraph = s.graph;
    s.ctx.insertionIndexVersion = indexedVersion;
    const session = startCanvasNodeDrag(s.ctx, {
      primaryId: 'r1',
      rootIds: ['r1', 'r2', 'f1'],
      anchorWorld: { x: 50, y: 50 },
    });
    session.sample({
      pointerWorld: { x: 90.137, y: 90.211 },
      modifiers: normalizeCanvasModifiers({
        ...EMPTY_MODIFIERS,
        ctrlKey: true,
      }),
    });
    return session;
  }

  it('isolates stale readout removal, canonical invalidation and index reconciliation', () => {
    const { s, indexedVersion } = fixture();
    const withReadout = (check: (session: CanvasNodeDragSession) => void) => {
      const session = startReadout(s, indexedVersion);
      try {
        check(session);
      } finally {
        session.cancel('pointer-cancel');
      }
      expect(s.presence.current).toBeNull();
      expect(s.localScene.isEmpty()).toBe(true);
    };
    try {
      withReadout((session) => {
        const presence = s.presence.current!;
        expect(s.ctx.insertionIndexVersion).toBeLessThan(s.graph.getVersion());
        expect(presence.rigidTranslation).toBeUndefined();
        const reader = getPreparedTranslationReadout(s.graph, presence);
        expect(reader).not.toBeNull();
        const nodes = ['r1', 'r2', 'f1'].map((id) => s.graph.getNode(id)!);
        expect(reader!.read(nodes, presence)).toEqual(
          translationPositionOracle(s.graph, nodes, presence),
        );
        expect(s.rec.commits).toEqual([]);
        session.cancel('pointer-cancel');
        expect(reader!.read(nodes, presence)).toBeNull();
        expect(s.presence.current).toBeNull();
      });
      withReadout((session) => {
        const old = s.presence.current!;
        expect(getPreparedTranslationReadout(s.graph, old)).not.toBeNull();
        s.graph.updateComponent('r2', 'transform', { width: 57 });
        expect(getPreparedTranslationReadout(s.graph, old)).toBeNull();
        session.sample({
          pointerWorld: { x: 93, y: 93 },
          modifiers: normalizeCanvasModifiers({
            ...EMPTY_MODIFIERS,
            ctrlKey: true,
          }),
        });
        expect(
          getPreparedTranslationReadout(s.graph, s.presence.current),
        ).toBeNull();
        expect(s.presence.current!.rigidTranslation).toBeUndefined();
      });
      s.graph.updateComponent('r2', 'transform', { width: 40 });
      expect(s.graph.getNode('r2')!.components.transform.width).toBe(40);
      withReadout((session) => {
        expect(
          getPreparedTranslationReadout(s.graph, s.presence.current),
        ).not.toBeNull();
        reconcileSpatialIndex(
          s.graph,
          s.ctx.spatialIndex,
          new Set(['__all__']),
        );
        s.ctx.insertionIndexVersion = s.graph.getVersion();
        session.sample({
          pointerWorld: { x: 91.213, y: 92.217 },
          modifiers: normalizeCanvasModifiers({
            ...EMPTY_MODIFIERS,
            ctrlKey: true,
          }),
        });
        const presence = s.presence.current!;
        expect(presence.rigidTranslation?.sourceGraph).toBe(s.graph);
        expect(presence.rigidTranslation?.sourceVersion).toBe(
          s.graph.getVersion(),
        );
        const nodes = ['r1', 'r2', 'f1'].map((id) => s.graph.getNode(id)!);
        expect(
          getPreparedTranslationReadout(s.graph, presence)!.read(
            nodes,
            presence,
          ),
        ).toEqual(translationPositionOracle(s.graph, nodes, presence));
      });
    } finally {
      s.ctx.worldTransformCache.dispose();
      s.drag.destroy();
      s.graph.destroy();
    }
  });
});

describe('cursor-driven drag parenting', () => {
  it.each([
    { mode: 'Move', secondX: 60, expected: 'nested' },
    { mode: 'Move', secondX: 200, expected: 'f1' },
    { mode: 'Duplicate', secondX: 60, expected: 'nested' },
    { mode: 'Duplicate', secondX: 200, expected: 'f1' },
  ] as const)(
    'lands the whole $mode selection in $expected using its combined size',
    async ({ mode, secondX, expected }) => {
      const s = setup({ withFrame: true, second: true, select: ['r1', 'r2'] });
      s.graph.updateComponent('r1', 'transform', { width: 40, height: 40 });
      s.graph.updateComponent('r2', 'transform', {
        x: secondX,
        width: 40,
        height: 40,
      });
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 25, y: 25, width: 130, height: 100 },
          }),
          id: 'nested',
        },
        'f1',
      );
      const session = startSession(s, 'r1', { x: 30, y: 30 }, ['r1', 'r2']);
      session.sample(inMode(mode, 475, 75));
      const outcome = await session.finish();
      expect(outcome.kind).toBe('committed');
      if (outcome.kind !== 'committed') return;
      expect(
        outcome.rootIds.map((id) => s.graph.getNode(id)?.parentId),
      ).toEqual([expected, expected]);
    },
  );

  it.each([
    { rotation: 0, expected: 'nested' },
    { rotation: 45, expected: 'f1' },
  ])(
    'chooses $expected from the size in a frame rotated $rotation degrees',
    async ({ rotation, expected }) => {
      const s = setup({ withFrame: true, select: ['r1'] });
      s.graph.updateComponent('r1', 'transform', {
        width: 120,
        height: 10,
        rotation: 45,
      });
      s.graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 25, y: 25, width: 100, height: 100, rotation },
          }),
          id: 'nested',
        },
        'f1',
      );
      const session = startSession(s, 'r1', { x: 70, y: 15 });
      session.sample(at(475, 75));
      await session.finish();
      expect(s.graph.getNode('r1')?.parentId).toBe(expected);
    },
  );

  it('lets a page-level frame in a section accept an oversized layer', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.addNode({
      ...createNode('section', {
        transform: { x: 350, width: 500, height: 350 },
      }),
      id: 'section',
    });
    s.graph.moveNode('f1', 'section');
    s.graph.updateComponent('f1', 'transform', { x: 50, width: 75 });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    session.sample(at(450, 50));
    await session.finish();
    expect(s.graph.getNode('r1')?.parentId).toBe('f1');
  });

  it('uses the size drawn at the start of the drag for a nested destination', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 25, y: 25, width: 125, height: 125 },
        }),
        id: 'nested',
      },
      'f1',
    );
    s.localScene
      .forOwner('layout', { role: 'derived-background' })
      .overrideNode('r1', { transform: { width: 150 } });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    session.sample(at(475, 75));
    await session.finish();
    expect(s.graph.getNode('r1')?.parentId).toBe('f1');
  });

  it.each([
    { x: 450, width: 50, expected: 'nested' },
    { x: 450, width: 120, expected: 'f1' },
    { x: 520, width: 50, expected: 'f1' },
  ])(
    'looks through a group and lands in $expected at x=$x with width=$width',
    async ({ x, width, expected }) => {
      const s = setup({ withFrame: true, select: ['r1'] });
      s.graph.updateComponent('r1', 'transform', { width, height: 50 });
      s.graph.addNode(
        {
          ...createNode('group', { transform: { width: 200, height: 150 } }),
          id: 'group',
        },
        'f1',
      );
      s.graph.addNode(
        {
          ...createNode('frame', { transform: { width: 100, height: 100 } }),
          id: 'nested',
        },
        'group',
      );
      s.graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 155, width: 45, height: 140 },
          }),
          id: 'group-sibling',
        },
        'group',
      );
      const session = startSession(s, 'r1', { x: 35, y: 35 });
      session.sample(at(x, 50));
      await session.finish();
      expect(s.graph.getNode('r1')?.parentId).toBe(expected);
    },
  );

  it('lets a grouped layer move freely within its current group', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.addNode(
      {
        ...createNode('group', {
          transform: { x: 25, y: 25, width: 200, height: 150 },
        }),
        id: 'group',
      },
      'f1',
    );
    s.graph.moveNode('r1', 'group');
    const session = startSession(s, 'r1', { x: 475, y: 75 });
    session.sample({
      pointerWorld: { x: 490, y: 85 },
      modifiers: { ...MOVE_MODIFIERS, snapBypass: true },
    });
    await session.finish();
    expect(s.graph.getNode('r1')?.parentId).toBe('group');
    expect(s.graph.getNode('r1')?.components.transform).toMatchObject({
      x: 25,
      y: 20,
    });
  });

  it('enters by the grip cursor even when most of the box stays outside', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.updateComponent('r1', 'transform', { width: 1000 });
    const session = startSession(s, 'r1', { x: 1000, y: 50 });
    session.sample(at(410, 50));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBe('f1');
  });

  it('does not enter just because the box overlaps a frame', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    const session = startSession(s, 'r1', { x: 15, y: 50 });
    session.sample(at(390, 50));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBeNull();
  });

  it('uses the physical cursor while Shift constrains the element to an axis', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.updateComponent('f1', 'transform', { y: 200, height: 100 });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    session.sample({
      pointerWorld: { x: 500, y: 250 },
      modifiers: AXIS_LOCK_MODIFIERS,
    });
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBe('f1');
  });

  it('reparents all carried roots while preserving their relative positions', async () => {
    const s = setup({ withFrame: true, second: true, select: ['r1', 'r2'] });
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
    session.sample(at(500, 150));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBe('f1');
    expect(s.graph.getNode('r2')!.parentId).toBe('f1');
    expect(
      s.graph.getNode('r2')!.components.transform.x -
        s.graph.getNode('r1')!.components.transform.x,
    ).toBe(190);
    expect(s.rec.commits).toEqual([{ label: 'Move' }]);
  });

  it('keeps an illegal root in place but lets the other selected roots enter', async () => {
    const s = setup({
      withFrame: true,
      second: true,
      nodeType: 'section',
      select: ['r1', 'r2'],
    });
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
    session.sample(at(500, 150));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBeNull();
    expect(s.graph.getNode('r2')!.parentId).toBe('f1');
  });

  it('keeps a protruding child until its entire box leaves its original frame', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.moveNode('r1', 'f1');
    s.graph.updateComponent('r1', 'transform', { x: 10, y: 10, width: 600 });
    const session = startSession(s, 'r1', { x: 900, y: 50 });
    session.sample(at(850, 50));
    expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
    session.sample(at(1200, 50));
    expect(s.localScene.getEffectiveParentId('r1')).toBeNull();
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBeNull();
  });

  it('lets an Alt duplicate leave Auto Layout without moving its source', async () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    const session = startSession(s, 'c1', { x: 50, y: 50 });
    session.sample({
      pointerWorld: { x: 700, y: 400 },
      modifiers: DUPLICATE_AND_BYPASS_MODIFIERS,
    });
    const outcome = await session.finish();
    expect(outcome.kind).toBe('committed');
    if (outcome.kind !== 'committed') return;
    expect(s.graph.getNode(outcome.rootIds[0]!)!.parentId).toBeNull();
    expect(s.graph.getNode('c1')!.parentId).toBe('al');
  });
});

describe('cursor drag parenting edge cases', () => {
  it.each([0, 100])(
    'protects a protruding box with height %s while moving toward its frame',
    async (height) => {
      const s = setup({ withFrame: true, select: ['r1'] });
      s.graph.moveNode('r1', 'f1');
      s.graph.updateComponent('r1', 'transform', {
        x: 10,
        y: 10,
        width: 600,
        height,
      });
      const session = startSession(s, 'r1', { x: 900, y: 10 });
      session.sample(at(850, 10));
      expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
      await session.finish();
      expect(s.graph.getNode('r1')!.parentId).toBe('f1');
    },
  );

  it('exits by cursor when the gesture began inside, even if the box still overlaps', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.moveNode('r1', 'f1');
    s.graph.updateComponent('r1', 'transform', { x: 10, y: 10, width: 600 });
    const session = startSession(s, 'r1', { x: 450, y: 50 });
    session.sample(at(750, 50));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBeNull();
  });

  it('lets another frame take a protected box before it fully leaves the original', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.moveNode('r1', 'f1');
    s.graph.updateComponent('r1', 'transform', { x: 10, y: 10, width: 600 });
    s.graph.addNode({
      ...createNode('frame', {
        transform: { x: 750, y: 0, width: 300, height: 300 },
      }),
      id: 'f2',
    });
    const session = startSession(s, 'r1', { x: 1100, y: 50 });
    session.sample(at(900, 50));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBe('f2');
  });

  it('does not fall back to the ancestor when the pointed nested frame refuses a child', async () => {
    const s = setup({ withFrame: true, nodeType: 'section', select: ['r1'] });
    s.graph.addNode({
      ...createNode('section', {
        transform: { x: 350, y: 0, width: 600, height: 500 },
      }),
      id: 'section',
    });
    s.graph.moveNode('f1', 'section');
    s.graph.updateComponent('f1', 'transform', { x: 50 });
    const session = startSession(s, 'r1', { x: 50, y: 50 });
    session.sample(at(500, 150));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBeNull();
  });

  it.each(['Move', 'Duplicate'] as const)(
    'lands every eligible %s root in Auto Layout even if the primary is refused',
    async (mode) => {
      const s = setup({ autoLayout: true, select: ['section', 'rect'] });
      s.graph.addNode({
        ...createNode('section', {
          transform: { x: 500, y: 0, width: 100, height: 100 },
        }),
        id: 'section',
      });
      s.graph.addNode({
        ...createNode('rect', {
          transform: { x: 620, y: 0, width: 50, height: 50 },
        }),
        id: 'rect',
      });
      const session = startSession(s, 'section', { x: 550, y: 50 }, [
        'section',
        'rect',
      ]);
      session.sample(inMode(mode, 150, 50));
      const outcome = await session.finish();
      expect(outcome.kind).toBe('committed');
      if (outcome.kind !== 'committed') return;
      const roots = outcome.rootIds.map((id) => s.graph.getNode(id)!);
      expect(
        roots.find((node) => node.type === 'section')!.parentId,
      ).toBeNull();
      const rect = roots.find((node) => node.type === 'rect')!;
      expect(rect.parentId).toBe('al');
      expect(s.graph.getChildIds('al').indexOf(rect.id)).toBeGreaterThanOrEqual(
        0,
      );
    },
  );
});

describe('drag parenting keeps the selected forest intact', () => {
  it('does not extract a selected descendant when its selected ancestor enters a frame', async () => {
    const s = setup({
      withFrame: true,
      nodeType: 'frame',
      select: ['r1', 'child'],
    });
    s.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 5, y: 5, width: 20, height: 20 },
        }),
        id: 'child',
      },
      'r1',
    );
    const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'child']);
    session.sample(at(500, 150));
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBe('f1');
    expect(s.graph.getNode('child')!.parentId).toBe('r1');
    expect(s.graph.getNode('child')!.components.transform).toMatchObject({
      x: 5,
      y: 5,
    });
  });
});

describe('protrusion protection expires permanently', () => {
  it('records full exit even while another frame is blocked by a Layers escape lock', async () => {
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.moveNode('r1', 'f1');
    s.graph.updateComponent('r1', 'transform', { x: 10, y: 10, width: 600 });
    s.graph.addNode({
      ...createNode('frame', {
        transform: { x: 1100, y: 0, width: 300, height: 300 },
      }),
      id: 'blocked',
    });
    s.state.getLocks = () => ({
      isEscapeLocked: (_nodeId, frameId) => frameId === 'blocked',
      isEnterLocked: () => false,
    });
    const session = startSession(s, 'r1', { x: 900, y: 50 });
    session.sample(at(1250, 50));
    expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
    session.sample(at(950, 50));
    expect(s.localScene.getEffectiveParentId('r1')).toBeNull();
    await session.finish();
    expect(s.graph.getNode('r1')!.parentId).toBeNull();
  });
});

describe('changing drag mode preserves settled parents', () => {
  it('keeps the whole selection in its entered frame when Alt is pressed and released', () => {
    vi.useFakeTimers();
    try {
      const s = setup({ withFrame: true, second: true, select: ['r1', 'r2'] });
      const session = startSession(s, 'r1', { x: 50, y: 50 }, ['r1', 'r2']);
      session.sample(at(500, 150));
      vi.advanceTimersByTime(50);
      expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
      expect(s.localScene.getEffectiveParentId('r2')).toBe('f1');
      session.sample(inMode('Duplicate', 500, 150));
      const copies = ghostIdsOf(s);
      expect(copies).toHaveLength(2);
      for (const id of copies)
        expect(s.localScene.getEffectiveParentId(id)).toBe('f1');
      session.sample(at(500, 150));
      expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
      expect(s.localScene.getEffectiveParentId('r2')).toBe('f1');
      session.cancel('pointer-cancel');
      expect(s.graph.getNode('r1')!.parentId).toBeNull();
      expect(s.localScene.isEmpty()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('whole-selection hierarchy preview publication', () => {
  it('publishes one coherent preview when many roots enter or leave a frame', () => {
    vi.useFakeTimers();
    try {
      const s = setup({ withFrame: true, select: ['r1'] });
      const ids = ['r1'];
      for (let i = 1; i < 400; i++) {
        const id = `carried-${i}`;
        s.graph.addNode({
          ...createNode('rect', {
            transform: { x: i * 20, y: 10, width: 10, height: 10 },
          }),
          id,
        });
        ids.push(id);
        s.selectedIds.add(id);
      }
      const publish = vi.fn();
      s.presence.provider.publishLocalScenePreview = publish;
      const session = startSession(s, 'r1', { x: 50, y: 50 }, ids);
      session.sample({
        pointerWorld: { x: 500, y: 150 },
        modifiers: SNAP_BYPASS_MODIFIERS,
      });
      vi.advanceTimersByTime(50);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish.mock.calls[0]![0].reparents).toHaveLength(400);
      for (const id of ids)
        expect(s.localScene.getEffectiveParentId(id)).toBe('f1');
      session.sample({
        pointerWorld: { x: 50, y: 50 },
        modifiers: SNAP_BYPASS_MODIFIERS,
      });
      expect(publish).toHaveBeenCalledTimes(2);
      expect(publish.mock.calls[1]![0]).toBeNull();
      for (const id of ids)
        expect(s.localScene.getEffectiveParentId(id)).toBeNull();
      session.cancel('pointer-cancel');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a dragged copy can return to its original parent', () => {
  it.each([null, 'f1'])(
    'restores the copy to %s after entering another frame',
    async (originalParent) => {
      vi.useFakeTimers();
      try {
        const s = setup({ withFrame: true, select: ['r1'] });
        if (originalParent) s.graph.moveNode('r1', originalParent);
        s.graph.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 300, height: 300 },
          }),
          id: 'other-frame',
        });
        const anchorX = originalParent ? 450 : 50;
        const session = startSession(s, 'r1', { x: anchorX, y: 50 });
        session.sample(inMode('Duplicate', 900, 150));
        vi.advanceTimersByTime(50);
        const copyId = ghostIdsOf(s)[0]!;
        expect(s.localScene.getEffectiveParentId(copyId)).toBe('other-frame');
        session.sample(inMode('Duplicate', originalParent ? 450 : 100, 150));
        vi.advanceTimersByTime(50);
        expect(s.localScene.getEffectiveParentId(copyId)).toBe(originalParent);
        expect(s.graph.getNode('r1')!.parentId).toBe(originalParent);
        expect(await session.finish()).toMatchObject({
          kind: 'committed',
          operation: 'Duplicate',
        });
        expect(s.graph.getNode(copyId)!.parentId).toBe(originalParent);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

it('publishes a single coherent reorder for Auto Layout siblings', () => {
  const s = setup({ autoLayout: true, select: ['c1'] });
  const publish = vi.fn();
  s.presence.provider.publishLocalScenePreview = publish;
  const session = startSession(s, 'c1', { x: 50, y: 50 });
  try {
    session.sample({
      pointerWorld: { x: 280, y: 50 },
      modifiers: SNAP_BYPASS_MODIFIERS,
    });
    expect(s.localScene.getEffectiveChildIds('al')).toEqual(['c2', 'c3', 'c1']);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![0].reorders).toHaveLength(3);
  } finally {
    session.cancel('pointer-cancel');
  }
});

it('drops the active guide when a snap target departs and restores it when the target returns', () => {
  const s = setup();
  s.graph.addNode({
    ...createNode('rect', {
      transform: { x: 200, y: 180, width: 100, height: 100 },
    }),
    id: 'target',
  });
  const harness = createStagingHarness(s.graph, {
    host: { getActivePageId: () => 'page-1' },
  });
  s.context.staging = harness.staging;
  const session = startSession(s, 'r1', { x: 50, y: 50 });
  try {
    const sources = () =>
      s.snapGuides.getGuides().filter((x) => x.sourceId === 'target');
    session.sample(at(239, 52));
    expect(sources().length).toBeGreaterThan(0);
    const old = s.graph.getVersion();
    const departing = harness.staging.beginDeparture({
      pageId: 'page-1',
      rootIds: ['target'],
    });
    expect(harness.staging.isStaged('target')).toBe(true);
    expect(s.graph.getVersion()).toBe(old);
    const staleAtRest = sources();
    session.sample(at(238, 53));
    const staleAfterMotion = sources();
    expect([staleAtRest, staleAfterMotion]).toEqual([[], []]);
    departing.end();
    session.sample(at(239, 52));
    expect(sources().length).toBeGreaterThan(0);
  } finally {
    session.cancel('pointer-cancel');
    harness.dispose();
  }
});
it('drops a projected Hug guide when another owner resizes a layout input', () => {
  const s = setup({ autoLayout: true, select: ['c1'] });
  s.graph.removeNode('c3');
  const layout = s.graph.getNode('al')!.components.children!.flexLayout!;
  s.graph.updateComponent('al', 'children', {
    flexLayout: {
      ...layout,
      sizing: { horizontal: 'hug', vertical: 'hug' },
      padding: { ...layout.padding, right: 17 },
    },
  });
  materializeSceneGeometry(s.graph, ['c1', 'c2', 'al']);
  const drag = startSession(s, 'c1', { x: 50, y: 50 });
  const remote = s.localScene.forOwner(Symbol('remote resize'));
  const guides = () =>
    s.snapGuides
      .getGuides()
      .filter(({ axis, sourceId }) => axis === 'x' && sourceId === 'al')
      .map((g) => g.value);
  try {
    drag.sample(at(276, 160));
    drag.sample(at(166, 165));
    expect(guides()).toEqual([117]);
    remote.overrideNode('c1', { appearance: { opacity: 0.9 } });
    s.snapGuides.update();
    expect(guides()).toEqual([117]);
    remote.overrideNode('c2', { transform: { width: 130 } });
    s.snapGuides.update();
    const immediatelyAfterResize = guides();
    drag.sample(at(196, 165));
    expect(guides()).toEqual([147]);
    expect(immediatelyAfterResize).not.toContain(117);
  } finally {
    remote.clear();
    drag.cancel('pointer-cancel');
  }
});

describe('NodeDragInteraction: a snap shows its guide', () => {
  const xGuides = (s: Setup) =>
    s.snapGuides.getGuides().filter((guide) => guide.axis === 'x');

  // Centring a 100-wide box on a 101-wide one needs x = .5. A layer the
  // preview writes in whole pixels (here one still carrying the absolute
  // item settings it had inside an Auto Layout) lands half a pixel short and
  // is still snapped, so its guide must stay.
  it.each([
    { parent: 'page', nested: false },
    { parent: 'frame', nested: true },
  ])(
    'keeps the centre guide through the whole-pixel write (parent=$parent)',
    ({ nested }) => {
      const s = setup({ second: true, withFrame: nested, select: ['r1'] });
      s.graph.updateComponent('r1', 'layoutChild', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        participation: 'absolute',
      });
      s.graph.updateComponent('r2', 'transform', {
        x: 200,
        y: 300,
        width: 101,
        height: 40,
      });
      if (nested) {
        s.graph.updateComponent('f1', 'transform', {
          x: 0,
          y: 0,
          width: 700,
          height: 700,
        });
        s.graph.moveNode('r1', 'f1');
        s.graph.moveNode('r2', 'f1');
      }
      const drag = startSession(s, 'r1', { x: 50, y: 50 });
      try {
        // r1's centre at 250.6: 0.1 from r2's centre at 250.5.
        drag.sample(at(240.6, 50));
        const x = s.presence.current?.overrides.get('r1')?.transform?.x;
        expect(Number.isInteger(x)).toBe(true);
        expect(Math.abs(x! + 50 - 250.5)).toBe(0.5);
        expect(xGuides(s)).toEqual([
          expect.objectContaining({ axis: 'x', value: 250.5, sourceId: 'r2' }),
        ]);
      } finally {
        drag.cancel('pointer-cancel');
      }
    },
  );

  it.each([
    { rotation: 0, snaps: true },
    { rotation: 30, snaps: false },
  ])(
    'snaps only where it shows the guide (pending drop rotation=$rotation)',
    ({ rotation, snaps }) => {
      const s = setup({ withFrame: true, second: true, select: ['r1'] });
      s.graph.updateComponent('f1', 'transform', { rotation });
      // r2's left edge at 600, far below: r1's right edge reaches 602.
      s.graph.updateComponent('r2', 'transform', { x: 600, y: 900 });
      const drag = startSession(s, 'r1', { x: 50, y: 50 });
      try {
        drag.sample(at(542, 140));
        const x = s.presence.current?.overrides.get('r1')?.transform?.x;
        expect(x).toBe(snaps ? 500 : 502);
        expect(xGuides(s).length > 0).toBe(snaps);
      } finally {
        drag.cancel('pointer-cancel');
      }
    },
  );

  it('keeps its guide through an unrelated edit while leaving an Auto Layout', () => {
    const s = setup({ autoLayout: true, select: ['c1'] });
    s.graph.removeNode('c3');
    const layout = s.graph.getNode('al')!.components.children!.flexLayout!;
    s.graph.updateComponent('al', 'children', {
      flexLayout: {
        ...layout,
        sizing: { horizontal: 'hug', vertical: 'hug' },
        padding: { ...layout.padding, right: 17 },
      },
    });
    materializeSceneGeometry(s.graph, ['c1', 'c2', 'al']);
    const drag = startSession(s, 'c1', { x: 50, y: 50 });
    try {
      drag.sample(at(276, 160));
      drag.sample(at(166, 165));
      expect(xGuides(s)).toEqual([
        expect.objectContaining({ sourceId: 'al', value: 117 }),
      ]);
      // A collaborator adds a layer far away: nothing the snap read changed.
      s.graph.addNode({
        ...createNode('rect', {
          transform: { x: 3000, y: 3000, width: 10, height: 10 },
        }),
        id: 'elsewhere',
      });
      expect(xGuides(s)).toEqual([
        expect.objectContaining({ sourceId: 'al', value: 117 }),
      ]);
    } finally {
      drag.cancel('pointer-cancel');
    }
  });

  it('re-snaps, rather than dropping its guide, when a collaborator moves the target', () => {
    const s = setup({ second: true, select: ['r1'] });
    s.graph.updateComponent('r2', 'transform', { x: 300, y: 900, width: 60 });
    const drag = startSession(s, 'r1', { x: 50, y: 50 });
    const x = () => s.presence.current?.overrides.get('r1')?.transform?.x;
    try {
      // r1's left edge 2 px short of r2's (300).
      drag.sample(at(338, 50));
      expect(x()).toBe(300);
      expect(xGuides(s)).toEqual([
        expect.objectContaining({ sourceId: 'r2', value: 300 }),
      ]);
      // Without a pointer move, r2's left edge goes to 301: still in reach.
      s.graph.updateComponent('r2', 'transform', { x: 301 });
      s.snapGuides.update();
      expect(xGuides(s)).toEqual([
        expect.objectContaining({ sourceId: 'r2', value: 301 }),
      ]);
      expect(x()).toBe(301);
    } finally {
      drag.cancel('pointer-cancel');
    }
  });

  it('snaps a turned layer by the box it is drawn in', () => {
    const s = setup({ second: true, select: ['r1'] });
    // 100 × 100 turned 45° about its centre (60, 60): drawn 141.42 wide.
    s.graph.updateComponent('r1', 'transform', { rotation: 45 });
    s.graph.updateComponent('r2', 'transform', { x: 300, y: 900, width: 60 });
    const half = 50 * Math.SQRT2;
    const drag = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      // The drawn left edge (60 - half + dx) 2 px right of r2's left edge.
      drag.sample(at(50 + 302 - (60 - half), 50));
      const x = s.presence.current?.overrides.get('r1')?.transform?.x;
      // Snapped by the drawn edge, then shown at the whole pixel the commit
      // writes: the edge sits within that rounding of the guide.
      expect(Number.isInteger(x)).toBe(true);
      expect(Math.abs(x! + 50 - half - 300)).toBeLessThanOrEqual(0.5);
      expect(xGuides(s)).toEqual([
        expect.objectContaining({ sourceId: 'r2', value: 300 }),
      ]);
    } finally {
      drag.cancel('pointer-cancel');
    }
  });

  it('snaps to the frame it was dragged into and to that frame’s children', () => {
    vi.useFakeTimers();
    const s = setup({ withFrame: true, select: ['r1'] });
    s.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 180, y: 200, width: 60, height: 40 },
        }),
        id: 'inner',
      },
      'f1',
    );
    const drag = startSession(s, 'r1', { x: 50, y: 50 });
    try {
      drag.sample(at(500, 120));
      vi.advanceTimersByTime(50);
      expect(s.localScene.getEffectiveParentId('r1')).toBe('f1');
      // r1's left edge 2 px short of inner's left edge (world 580).
      drag.sample(at(618, 120));
      expect(s.presence.current?.overrides.get('r1')?.transform?.x).toBe(580);
      expect(xGuides(s)).toEqual([
        expect.objectContaining({ value: 580, sourceId: 'inner' }),
      ]);
    } finally {
      drag.cancel('pointer-cancel');
      vi.useRealTimers();
    }
  });
});

describe('NodeDragInteraction: leaving an Auto Layout', () => {
  it.each(['Move', 'Duplicate'] as const)(
    'a Fill child dropped outside becomes Fixed at the size it was drawn (%s)',
    async (mode) => {
      const s = setup({ autoLayout: true, select: ['c1'] });
      s.graph.updateComponent('c1', 'layoutChild', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      });
      materializeSceneGeometry(s.graph, ['c1', 'c2', 'c3', 'al']);
      // 400 wide, two fixed 100s and two 10 gaps: Fill takes 180.
      expect(s.graph.getNode('c1')!.components.transform.width).toBe(180);
      const drag = startSession(s, 'c1', { x: 50, y: 50 });
      const modifiers = normalizeCanvasModifiers({
        ...EMPTY_MODIFIERS,
        altKey: mode === 'Duplicate',
      });
      drag.sample({ pointerWorld: { x: 600, y: 500 }, modifiers });
      const outcome = await drag.finish();
      expect(outcome).toMatchObject({ kind: 'committed', operation: mode });
      const id =
        outcome.kind === 'committed' ? outcome.rootIds[0]! : 'unreachable';
      const dropped = s.graph.getNode(id)!;
      expect(dropped.parentId).toBeNull();
      expect(dropped.components.layoutChild?.sizing).toEqual({
        horizontal: 'fixed',
        vertical: 'fixed',
      });
      expect(dropped.components.transform.width).toBe(180);
    },
  );
});

describe('sections absorbing after a multi-layer move', () => {
  // r1 (10,10 100×100) is the grabbed layer; two sections and a rectangle
  // inside the first one ride along, 1000 to the right, each section landing
  // over its own still rectangle.
  const build = () => {
    const s = setup({ select: ['r1', 'secA', 'secB', 'carried'] });
    const add = (
      type: 'section' | 'rect',
      id: string,
      x: number,
      size: number,
    ) =>
      s.graph.addNode({
        ...createNode(type, {
          transform: { x, y: 0, width: size, height: size, rotation: 0 },
        }),
        id,
      });
    add('section', 'secA', 400, 200);
    add('section', 'secB', 700, 200);
    add('rect', 'carried', 450, 40);
    add('rect', 'stillA', 1450, 40);
    add('rect', 'stillB', 1750, 40);
    return s;
  };
  const carried = ['r1', 'secA', 'secB', 'carried'];

  it('lets every carried section absorb, whichever layer was grabbed', async () => {
    const s = build();
    const session = startSession(s, 'r1', { x: 50, y: 50 }, carried);
    session.sample(at(1050, 50));
    const outcome = await session.finish();
    expect(outcome.kind).toBe('committed');
    expect(s.graph.getNode('stillA')!.parentId).toBe('secA');
    expect(s.graph.getNode('stillB')!.parentId).toBe('secB');
  });

  it('never absorbs a layer carried with the section', async () => {
    const s = build();
    const session = startSession(s, 'secA', { x: 500, y: 50 }, carried);
    session.sample(at(1500, 50));
    await session.finish();
    expect(s.graph.getNode('stillA')!.parentId).toBe('secA');
    expect(s.graph.getNode('stillB')!.parentId).toBe('secB');
    expect(s.graph.getNode('carried')!.parentId).toBeNull();
  });
});
