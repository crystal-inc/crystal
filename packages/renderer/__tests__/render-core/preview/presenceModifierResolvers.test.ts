/**
 * A live Option-drag's ghost copy must reach render-core as a modifier. Drives
 * the real gesture through the real resolvers and bridge, since a ghost exists
 * only in the overlay, never in the committed graph.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from '../delta/_deltaDecodeV2';
import {
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { EMPTY_MODIFIERS, normalizeCanvasModifiers } from '@repo/shared';
import type { GesturePresence } from '../../../src/core/PresenceProvider';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { CanvasStateProvider } from '../../../src/types';
import {
  startCanvasNodeDrag,
  type DragSample,
} from '../../../src/interactions/gestures/NodeDragInteraction/CanvasNodeDragSession';
import { createPresenceModifierBridge } from '../../../src/render-core/preview/PresenceModifierBridge';
import { createPresenceModifierResolvers } from '../../../src/render-core/preview/presenceModifierResolvers';
import { testCanvasStateProvider } from '../../interactions/_testCanvasStateProvider';
import { nodeSelection } from '../../_sceneSelection';

/**
 * Option AND physical Control: Duplicate with snapping off, so the expected
 * translations measure the gesture rather than a snap correction.
 */
const DUPLICATE_NO_SNAP = normalizeCanvasModifiers({
  ...EMPTY_MODIFIERS,
  altKey: true,
  ctrlKey: true,
});

interface ModifierCall {
  readonly id: number;
  readonly tx: number;
  readonly ty: number;
}

interface Fixture {
  readonly graph: SceneGraph;
  readonly serializer: DeltaSerializerV2 | null;
  readonly localScene: LocalScene;
  readonly ctx: SharedEngineContext;
  readonly presence: () => GesturePresence | null;
  readonly modifiers: ModifierCall[];
  /** `internedId` for a string id, minted on first sight — as the serializer does. */
  readonly internedId: (id: string) => number;
  /** Push the current presence frame through the real bridge. */
  readonly applyPresence: () => void;
}

function addRect(
  graph: SceneGraph,
  id: string,
  box: { x: number; y: number; width: number; height: number },
  parentId?: string,
): void {
  graph.addNode(
    { ...createNode('rect', { transform: { ...box, rotation: 0 } }), id },
    parentId,
  );
}

/**
 * A rect at the page root and a second one nested inside a frame, so a copy can
 * be dragged in both of the two frames the offset arithmetic distinguishes.
 */
function fixture(selected: readonly string[], wireGeometry = false): Fixture {
  const graph = createStandaloneSceneGraph();
  addRect(graph, 'r1', { x: 10, y: 10, width: 100, height: 100 });
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 200, y: 300, width: 400, height: 400, rotation: 0 },
    }),
    id: 'frame',
  });
  addRect(graph, 'r2', { x: 10, y: 10, width: 100, height: 100 }, 'frame');

  const localScene = new LocalScene(graph);
  const selectedIds = new Set(selected);
  let current: GesturePresence | null = null;

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    tryReleaseLock: vi.fn(),
    tryReleaseLocks: vi.fn(),
    select: vi.fn(),
    setDropTargetFrame: vi.fn(),
    moveNode: (id: string, parentId: string | null, index?: number) =>
      graph.moveNode(id, parentId, index),
    updateComponent: vi.fn(),
    commit: vi.fn(async () => undefined),
  }) as CanvasStateProvider;

  const ctx = {
    state,
    localScene,
    worldTransformCache: new WorldTransformCache(),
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
    requestRender: vi.fn(),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  const modifiers: ModifierCall[] = [];
  const interned = new Map<string, number>();
  const internedId = (id: string): number => {
    const existing = interned.get(id);
    if (existing !== undefined) return existing;
    const next = interned.size + 1;
    interned.set(id, next);
    return next;
  };

  const serializer = wireGeometry
    ? new DeltaSerializerV2(graph, localScene)
    : null;
  const resolvers = createPresenceModifierResolvers(graph, localScene, (id) =>
    serializer?.projectedTransform(id),
  );
  const bridge = createPresenceModifierBridge(
    {
      setModifier: (id, tx, ty) => modifiers.push({ id, tx, ty }),
      setModifierBox: () => {},
      setModifierCorner: () => {},
      cleanModifiers: () => {},
    },
    internedId,
    resolvers.baseLocalBox,
    resolvers.bodyParentOffset,
    resolvers.baseWorldTransform,
    resolvers.committedParentOffset,
  );

  return {
    graph,
    serializer,
    localScene,
    ctx,
    presence: () => current,
    modifiers,
    internedId,
    applyPresence: () => bridge.apply(current),
  };
}

function sampleAt(x: number, y: number): DragSample {
  return { pointerWorld: { x, y }, modifiers: DUPLICATE_NO_SNAP };
}

/** The one ghost the Duplicate mode projected. */
function soleGhostId(f: Fixture): string {
  const ghosts = [...f.localScene.ghostIds()];
  expect(ghosts).toHaveLength(1);
  return ghosts[0]!;
}

describe('presence modifier resolvers — an Option-drag copy is carried, not left on its source', () => {
  it('emits a translation modifier for a ROOT-level ghost copy', () => {
    const f = fixture(['r1']);
    const session = startCanvasNodeDrag(f.ctx, {
      primaryId: 'r1',
      rootIds: ['r1'],
      anchorWorld: { x: 60, y: 60 },
    });

    // One post-threshold Duplicate sample: the pointer travels +100 on both
    // axes, so the copy's world target is (110, 110) against a source that
    // stays at (10, 10).
    session.sample(sampleAt(160, 160));

    const ghostId = soleGhostId(f);
    const presence = f.presence();
    expect(presence?.kind).toBe('drag');
    expect(presence?.overrides.get(ghostId)?.transform).toMatchObject({
      x: 110,
      y: 110,
    });

    f.applyPresence();

    // The ghost is told to move: local off its mirrored (10, 10) at the root,
    // so the full 100 on each axis.
    expect(f.modifiers).toEqual([
      { id: f.internedId(ghostId), tx: 100, ty: 100 },
    ]);
  });

  it('emits a translation modifier for a ghost copy nested in a frame, in the FRAME’s local space', () => {
    const f = fixture(['r2']);
    // `r2` sits at frame-local (10, 10) inside a frame at (200, 300), so its
    // world origin is (210, 310) and its centre is (260, 360).
    const session = startCanvasNodeDrag(f.ctx, {
      primaryId: 'r2',
      rootIds: ['r2'],
      anchorWorld: { x: 260, y: 360 },
    });

    session.sample(sampleAt(360, 460));

    const ghostId = soleGhostId(f);
    const presence = f.presence();
    // The override is WORLD, as the drag's contract says.
    expect(presence?.overrides.get(ghostId)?.transform).toMatchObject({
      x: 310,
      y: 410,
    });

    f.applyPresence();

    // `set_modifier` is in the parent frame's LOCAL space: the frame's
    // (200, 300) and the ghost's local (10, 10) both come back out.
    expect(f.modifiers).toEqual([
      { id: f.internedId(ghostId), tx: 100, ty: 100 },
    ]);
  });

  it('moves a ghost under a rotated frame along the cursor on the wire', () => {
    const f = fixture(['r2'], true);
    const serializer = f.serializer!;
    f.graph.updateComponent('frame', 'transform', { rotation: 90 });
    const session = startCanvasNodeDrag(f.ctx, {
      primaryId: 'r2',
      rootIds: ['r2'],
      anchorWorld: { x: 540, y: 360 },
    });
    const pool = new DecodedPoolV2();
    try {
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      session.sample(sampleAt(575, 400));
      applyDeltaV2ToPool(pool, serializer.serializeIncremental());
      const ghostId = soleGhostId(f);
      expect(pool.get(serializer.internedId(ghostId)!)!).toMatchObject({
        x: 10,
        y: 10,
      });

      f.applyPresence();
      // +35/+40 in canvas coordinates is +40/-35 in the 90° parent's axes.
      expect(f.modifiers).toEqual([
        { id: f.internedId(ghostId), tx: 40, ty: -35 },
      ]);
    } finally {
      session.cancel('pointer-cancel');
      serializer.dispose();
    }
  });

  it('keeps the wire body at the cursor while leaving and reentering Auto Layout', () => {
    const f = fixture(['r2'], true);
    const serializer = f.serializer!;
    const flexLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      padding: { left: 10, right: 10, top: 10, bottom: 10 },
    } as const;
    f.graph.updateComponent('frame', 'transform', { rotation: 90 });
    f.graph.updateComponent('frame', 'children', {
      flexLayout,
      clipContent: true,
    });
    f.graph.addNode({
      ...createNode('frame', {
        transform: { x: 850, y: 300, width: 360, height: 350 },
        children: { flexLayout },
      }),
      id: 'destination',
    });
    const pool = new DecodedPoolV2();
    const session = startCanvasNodeDrag(f.ctx, {
      primaryId: 'r2',
      rootIds: ['r2'],
      anchorWorld: { x: 540, y: 360 },
    });
    try {
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      const modifiers = {
        ...normalizeCanvasModifiers(EMPTY_MODIFIERS),
        snapBypass: true,
      };
      for (const [x, y, opacity] of [
        [700, 800, 1],
        [900, 360, 0.5],
        [750, 800, 1],
      ] as const) {
        session.sample({ pointerWorld: { x, y }, modifiers });
        applyDeltaV2ToPool(pool, serializer.serializeIncremental());
        const carried = pool.get(serializer.internedId('r2')!)!;
        expect(carried.opacity).toBe(opacity);
        const carrier = pool.get(carried.parent)!;
        expect(carrier).toMatchObject({
          parent: 0,
          x: 0,
          y: 0,
          rotation: 90,
        });
        f.applyPresence();
        const local = f.modifiers
          .filter(({ id }) => id === f.internedId('r2'))
          .at(-1)!;
        // The carried 100×100 box is centred on its last pointer sample
        // through a 90° carrier that rotates around the page origin.
        expect(-(carried.y + local.ty + 50)).toBe(x);
        expect(carried.x + local.tx + 50).toBe(y);
      }
    } finally {
      session.cancel('pointer-cancel');
      serializer.dispose();
    }
    expect(f.localScene.isEmpty()).toBe(true);
  });

  it('still resolves an ordinary REAL node, whose box the overlay does not touch', () => {
    const f = fixture(['r1']);
    const session = startCanvasNodeDrag(f.ctx, {
      primaryId: 'r1',
      rootIds: ['r1'],
      anchorWorld: { x: 60, y: 60 },
    });

    // No Option: a plain Move, carrying the committed node itself.
    session.sample({
      pointerWorld: { x: 160, y: 160 },
      modifiers: normalizeCanvasModifiers({
        ...EMPTY_MODIFIERS,
        ctrlKey: true,
      }),
    });

    expect([...f.localScene.ghostIds()]).toEqual([]);
    f.applyPresence();
    expect(f.modifiers).toEqual([{ id: f.internedId('r1'), tx: 100, ty: 100 }]);
  });

  it('keeps a held drag at its world target when a live reorder changes its wire Auto Layout slot', () => {
    const f = fixture(['r2'], true);
    const serializer = f.serializer;
    if (!serializer) throw new Error('Missing wire fixture');
    let session: ReturnType<typeof startCanvasNodeDrag> | undefined;
    try {
      f.graph.updateComponent('frame', 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
      });
      addRect(
        f.graph,
        'r3',
        { x: 120, y: 10, width: 100, height: 100 },
        'frame',
      );
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      session = startCanvasNodeDrag(f.ctx, {
        primaryId: 'r2',
        rootIds: ['r2'],
        anchorWorld: { x: 260, y: 360 },
      });
      session.sample({
        pointerWorld: { x: 350, y: 350 },
        modifiers: normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        }),
      });
      applyDeltaV2ToPool(pool, serializer.serializeIncremental());
      expect(pool.get(serializer.internedId('r2')!)!).toMatchObject({
        x: 120,
        y: 10,
      });
      f.applyPresence();
      // Parent world (200,300), resolved slot (120,10), desired world (300,300).
      // The authored node still has (10,10); the modifier starts at (120,10).
      expect(
        f.modifiers.filter((call) => call.id === f.internedId('r2')).at(-1),
      ).toEqual({
        id: f.internedId('r2'),
        tx: -20,
        ty: -10,
      });
      session.sample({
        pointerWorld: { x: 700, y: 600 },
        modifiers: normalizeCanvasModifiers({
          ...EMPTY_MODIFIERS,
          ctrlKey: true,
        }),
      });
      applyDeltaV2ToPool(pool, serializer.serializeIncremental());
      f.applyPresence();
      expect(serializer.projectedTransform('r2')).toBeUndefined();
      expect(
        f.modifiers.filter((call) => call.id === f.internedId('r2')).at(-1),
      ).toEqual({
        id: f.internedId('r2'),
        tx: 640,
        ty: 540,
      });
    } finally {
      session?.cancel('pointer-cancel');
      serializer.dispose();
    }
  });
});

// Drag targets are world coordinates. The native modifier moves along the
// parent's local axes, so the complete parent inverse must preserve the world
// pointer delta, including when either parent axis is reflected.
it('preserves the world pointer delta through ordinary, rotated and mirrored parents', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 300, y: 200, width: 400, height: 300 },
    }),
    id: 'frame',
  });
  const child = {
    ...createNode('rect', {
      transform: { x: 40, y: 60, width: 120, height: 80 },
    }),
    id: 'child',
  };
  graph.addNode(child, 'frame');
  const calls: { tx: number; ty: number }[] = [];
  const resolvers = createPresenceModifierResolvers(
    graph,
    new LocalScene(graph),
  );
  const bridge = createPresenceModifierBridge(
    {
      setModifier: (_id, tx, ty) => calls.push({ tx, ty }),
      setModifierBox: () => {},
      setModifierCorner: () => {},
      cleanModifiers: () => {},
    },
    (id) => (id === 'child' ? 1 : undefined),
    resolvers.baseLocalBox,
    resolvers.bodyParentOffset,
    resolvers.baseWorldTransform,
    resolvers.committedParentOffset,
  );
  const delta = { x: 25, y: 40 };
  const { x, y, width, height } = child.components.transform;
  const centre = { x: x + width / 2, y: y + height / 2 };

  try {
    for (const [label, rotation, flipHorizontal] of [
      ['mirrored vertically', -180, true],
      ['rotated 30°', 30, false],
      ['mirrored horizontally', 0, true],
      ['untransformed', 0, false],
    ] as const) {
      graph.updateComponent('frame', 'transform', { rotation, flipHorizontal });
      const start = getWorldTransform(graph, 'child');
      bridge.apply({
        gestureId: 'drag',
        kind: 'drag',
        nodeIds: ['child'],
        overrides: new Map([
          [
            'child',
            {
              transform: {
                ...child.components.transform,
                x: start.x + delta.x,
                y: start.y + delta.y,
              },
            },
          ],
        ]),
      });

      expect(calls, label).toHaveLength(1);
      const { tx, ty } = calls[0]!;
      const parentWorld = nodeWorldAffine(graph, 'frame');
      const before = mapAffinePoint(parentWorld, centre);
      const after = mapAffinePoint(parentWorld, {
        x: centre.x + tx,
        y: centre.y + ty,
      });
      expect(after.x - before.x, label).toBeCloseTo(delta.x, 6);
      expect(after.y - before.y, label).toBeCloseTo(delta.y, 6);
      bridge.apply(null);
      calls.length = 0;
    }
  } finally {
    bridge.apply(null);
    graph.destroy();
  }
});
