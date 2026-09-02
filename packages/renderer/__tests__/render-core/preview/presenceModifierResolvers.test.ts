/**
 * The seam between a live Option-drag and the pixels that should show its copy.
 *
 * Every stage UPSTREAM of this seam has its own passing suite: the duplicate
 * forest, the `LocalScene` ghosts it projects, the presence frame that carries
 * them, and the merged entries the delta layer serializes. All of it was
 * correct while the copy was invisible for the whole gesture, because the one
 * thing nothing asserted was that the presence override reaches render-core as
 * a MODIFIER — and it did not: the resolvers `RenderCoreGraphBinding` installs
 * read the COMMITTED graph, where a ghost does not exist, so the bridge emitted
 * no modifier at all for the copy and render-core painted it at the position it
 * was serialized at, which is exactly on top of the source it was cloned from.
 *
 * So these tests drive the real gesture and assert the last translation in the
 * chain, through the real `createPresenceModifierResolvers` and the real
 * `createPresenceModifierBridge`. Restating the resolvers in a fixture — which
 * is what `TransformInteraction.previewShear` does, reasonably, for a question
 * that is about the bridge's arithmetic — is precisely what let this survive.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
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
 * Option AND physical Control: Duplicate, with snapping off.
 *
 * Snap is not the subject here and it is not neutral — it would silently
 * correct the target, so the expected translation below would be measuring the
 * snap rather than the gesture. Control is the one modifier that means "off the
 * grid", which is the same reason the E2E spec instead picks a landing with no
 * target within threshold.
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
function fixture(selected: readonly string[]): Fixture {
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

  const resolvers = createPresenceModifierResolvers(graph, localScene);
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

    // The whole claim: the ghost is TOLD to move. The delta is local off the
    // box the serializer mirrored — (10, 10) at the root — so it is the full
    // 100 on each axis.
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

    // `set_modifier` speaks the LOCAL frame of the parent render-core mirrors
    // the ghost under — the frame — so the world target has the frame's own
    // (200, 300) taken back out before the ghost's local (10, 10) is
    // subtracted. Reading the root offset here instead would send 300/410 and
    // fling the copy a frame-offset away.
    expect(f.modifiers).toEqual([
      { id: f.internedId(ghostId), tx: 100, ty: 100 },
    ]);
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
});
