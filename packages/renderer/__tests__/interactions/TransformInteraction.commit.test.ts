/**
 * TransformInteraction — the COMMIT path (onPointerUp), driven end-to-end.
 *
 * These paths were previously UNTESTED — the presence-reading suites
 * (modifiers / groupScale / constraintReflow / snapBypass / forkHandleGrab)
 * never call `onPointerUp`, so they'd stay green even if the commit regressed.
 * The migration to `NodeLiveEditSession` routes commit through
 * `gesture.commit(label, finalize)`, where the `finalize` REPLACES the default
 * `writeOverridesToGraph`. That distinction is load-bearing here:
 *
 *  - The gesture PREVIEWS constraint-frame children live (presence), but the
 *    committed set is `lastUpdates` — which EXCLUDES those children. Writing them
 *    on commit would let `SceneGeometrySystem` reflow the already-reflowed child off
 *    a stale prev-size → double-apply (a `max` child would land at 260, not 160).
 *    The commit must therefore coordinate with `SceneGeometrySystem`.
 *  - The commit carries two side effects the override map can't express: a
 *    resized auto-layout frame's `widthSizing`/`heightSizing` → `'fixed'`, and a
 *    resized text node's `autoResize` → `'fixed'`.
 *
 * Every test asserts the COMMITTED graph (not presence) after `onPointerUp`.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import type { CanvasStateProvider } from '../../src/types';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';

function makeCtx(graph: ReturnType<typeof createStandaloneSceneGraph>, selectedIds: Set<string>) {
  let lastPresence: unknown = null;
  const commits: string[] = [];

  const state = {
    getGraph: () => graph,
    getSelection: () => ({
      selectedIds,
      hoveredId: null,
      dropTargetFrameId: null,
    }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    // Runs the commit body synchronously against the real graph (mirrors
    // doc.atomic's one-batch semantics closely enough for these assertions) and
    // records the label so "one undo entry" is a length-1 check.
    commit: async (label: string, fn: (scene: typeof graph) => void): Promise<void> => {
      commits.push(label);
      fn(graph);
    },
    commitEphemeral: (write: () => void) => write(),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      setLocalPresence: (p: unknown) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) => (name === 'snap' ? { setGuides: vi.fn(), clearGuides: vi.fn() } : undefined),
  } as unknown as SharedEngineContext;

  return { ctx, getPresence: () => lastPresence, commits };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function ptr(type: string, screenX: number, screenY: number): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

/** Minimal DirtyFlags for driving SceneGeometrySystem.update in a test. */
function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
  };
}

describe('TransformInteraction commit — constraint children are NOT double-applied', () => {
  it('commits parent + constraint child atomically, then the system does not apply it twice', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100 },
      }),
      id: 'f',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 60, y: 10, width: 20, height: 20 },
        }),
        id: 'a',
      },
      'f',
    );
    graph.updateComponent('a', 'constraints', {
      horizontal: 'max',
      vertical: 'min',
    });

    const { ctx, commits } = makeCtx(graph, new Set(['f']));

    // SceneGeometrySystem must first see the frame at 100 (seeds its last size), so a
    // later resize registers as a size delta rather than a first-sight seed.
    const system = new SceneGeometrySystem();
    system.init({
      state: {
        getGraph: () => graph,
        commitEphemeral: (write: () => void) => write(),
      },
    } as never);
    system.update(emptyDirty()); // seed frame lastSize = 100×100

    const t = new TransformInteraction(ctx);
    // Grab the E handle at world (100,50), widen the frame 100→200.
    t.onPointerDown(ptr('pointerdown', 100, 50), { x: 100, y: 50 }, RECT);
    t.onPointerMove(ptr('pointermove', 200, 50), { x: 200, y: 50 }, RECT);
    await t.onPointerUp(ptr('pointerup', 200, 50));

    // Exactly one undo entry.
    expect(commits).toEqual(['Resize']);
    // The frame box committed to 200.
    expect(graph.getNode('f')!.components.transform.width).toBe(200);
    // The gesture writes the resolved child in the SAME atomic as the frame.
    expect(graph.getNode('a')!.components.transform.x).toBe(160);

    // The coordination token advances SceneGeometrySystem's baseline without a
    // second reflow. A stale 100px baseline would incorrectly move x to 260.
    system.update(emptyDirty());
    expect(graph.getNode('a')!.components.transform.x).toBe(160);
  });
});

describe('TransformInteraction commit — sizing-mode side effects', () => {
  it('resizing an auto-layout frame commits widthSizing/heightSizing = fixed', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100 },
      }),
      id: 'af',
    });
    // DEFAULT_LAYOUT_CONFIG hugs on both axes — so the flip to 'fixed' is visible.
    graph.updateComponent('af', 'children', { layout: DEFAULT_LAYOUT_CONFIG });

    const { ctx, commits } = makeCtx(graph, new Set(['af']));
    const t = new TransformInteraction(ctx);
    // Grab the SE corner at world (100,100), drag to (150,150) → both dims change.
    t.onPointerDown(ptr('pointerdown', 100, 100), { x: 100, y: 100 }, RECT);
    t.onPointerMove(ptr('pointermove', 150, 150), { x: 150, y: 150 }, RECT);
    await t.onPointerUp(ptr('pointerup', 150, 150));

    expect(commits).toEqual(['Resize']);
    const layout = graph.getNode('af')!.components.children!.layout!;
    expect(layout.widthSizing).toBe('fixed');
    expect(layout.heightSizing).toBe('fixed');
  });

  it('resizing a text node commits autoResize = fixed', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 40 },
      }),
      id: 't',
    });
    // Start from a non-fixed autoResize so the flip is observable.
    graph.updateComponent('t', 'text', { autoResize: 'auto-both' });

    const { ctx, commits } = makeCtx(graph, new Set(['t']));
    const t = new TransformInteraction(ctx);
    // Grab the SE corner at world (100,40), drag to (150,80).
    t.onPointerDown(ptr('pointerdown', 100, 40), { x: 100, y: 40 }, RECT);
    t.onPointerMove(ptr('pointermove', 150, 80), { x: 150, y: 80 }, RECT);
    await t.onPointerUp(ptr('pointerup', 150, 80));

    expect(commits).toEqual(['Resize']);
    expect(graph.getNode('t')!.components.text!.autoResize).toBe('fixed');
  });
});

describe('TransformInteraction commit — one entry per gesture, cancel discards', () => {
  it('a plain resize commits the moved node exactly once', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80 },
      }),
      id: 'a',
    });

    const { ctx, commits, getPresence } = makeCtx(graph, new Set(['a']));
    const t = new TransformInteraction(ctx);
    // Grab the E handle at world (200,90), widen +50 → width 150.
    t.onPointerDown(ptr('pointerdown', 200, 90), { x: 200, y: 90 }, RECT);
    t.onPointerMove(ptr('pointermove', 250, 90), { x: 250, y: 90 }, RECT);
    await t.onPointerUp(ptr('pointerup', 250, 90));

    // ONE undo entry, the committed width, presence cleared.
    expect(commits).toEqual(['Resize']);
    expect(graph.getNode('a')!.components.transform.width).toBe(150);
    expect(getPresence()).toBeNull();
  });

  it('pointercancel discards — no commit, committed graph unchanged, presence cleared', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80 },
      }),
      id: 'a',
    });

    const { ctx, commits, getPresence } = makeCtx(graph, new Set(['a']));
    const t = new TransformInteraction(ctx);
    // Grab the SE corner at world (200,130), drag, then CANCEL.
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    t.onPointerMove(ptr('pointermove', 300, 200), { x: 300, y: 200 }, RECT);
    await t.onPointerUp(ptr('pointercancel', 300, 200));

    expect(commits).toEqual([]);
    // Node snaps back to its pre-gesture transform (never committed).
    expect(graph.getNode('a')!.components.transform).toMatchObject({
      x: 100,
      y: 50,
      width: 100,
      height: 80,
    });
    expect(getPresence()).toBeNull();
  });

  it('a bare handle-click (down then up, no move) commits nothing', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80 },
      }),
      id: 'a',
    });

    const { ctx, commits, getPresence } = makeCtx(graph, new Set(['a']));
    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 200, 90), { x: 200, y: 90 }, RECT);
    await t.onPointerUp(ptr('pointerup', 200, 90));

    // No preview → no atomic → no undo entry; the begin() seed is cleared.
    expect(commits).toEqual([]);
    expect(getPresence()).toBeNull();
    expect(graph.getNode('a')!.components.transform).toMatchObject({
      x: 100,
      y: 50,
      width: 100,
      height: 80,
    });
  });
});
