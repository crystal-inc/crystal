/**
 * TransformInteraction — a resize that changes an auto-layout container's box
 * reflows the layout LIVE in presence, and the preview equals what the
 * post-commit `SceneGeometrySystem` settles on after pointerup.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  type SceneChangeSource,
  type SceneTarget,
} from '@repo/engine/scene';
import { LocalScene } from '@repo/engine/scene';
import {
  componentFieldTarget,
  createNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { nodeSelection } from '../_sceneSelection';
import {
  applyEditIntentsToGraph,
  testCanvasStateProvider,
} from './_testCanvasStateProvider';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';

type Graph = SceneGraph;
const fixtureDocs = new WeakMap<Graph, Y.Doc>();
function createStandaloneSceneGraph(): Graph {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
  fixtureDocs.set(graph, doc);
  return graph;
}

interface Presence {
  kind: string;
  nodeIds: readonly string[];
  overrides: Map<
    string,
    { transform?: { x: number; y: number; width: number; height: number } }
  >;
}

function makeCtx(graph: Graph, selectedIds: Set<string>) {
  let lastPresence: Presence | null = null;
  const captureCreationProperties = vi.fn(
    (_targets: readonly SceneTarget[]) => {},
  );
  const authoredOrigin = {};
  // The document layer's role: classify the authored origin it owns.
  graph.setChangeSourceClassifier(({ local, origin }) => ({
    kind: !local
      ? 'remote'
      : origin === authoredOrigin
        ? 'local-authored'
        : 'local-derived',
  }));
  let editable = true;
  const commit = vi.fn(async (_label: string, fn: (scene: Graph) => void) => {
    fixtureDocs.get(graph)!.transact(() => fn(graph), authoredOrigin);
  });
  const commitEditIntents = vi.fn(
    async (_label: string, intents: readonly EditIntent[]) => {
      fixtureDocs
        .get(graph)!
        .transact(
          () => applyEditIntentsToGraph(graph, intents),
          authoredOrigin,
        );
    },
  );
  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    commit,
    commitEditIntents,
    createCreationPropertyCapture: () => captureCreationProperties,
    getGeometryPublicationPermit: (source: SceneChangeSource) =>
      source.kind === 'local-authored' ? () => editable : null,
    commitEphemeral: (fn: () => void) => fn(),
  });
  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      getRemotePresences: () => new Map(),
      setLocalPresence: (p: Presence | null) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;
  return {
    ctx,
    commit,
    commitEditIntents,
    captureCreationProperties,
    getPresence: () => lastPresence,
    revoke: () => {
      editable = false;
    },
  };
}

const RECT = { left: 0, top: 0 } as DOMRect;

// Moves hold physical Control, the snap bypass, so sibling edges cannot pull the
// handle. An Apple UA keeps Control from also being `primary` (Ctrl elsewhere),
// which would resize without constraints.
beforeEach(() => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
});
afterEach(() => {
  vi.restoreAllMocks();
});

function ptr(type: string, x: number, y: number): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: type === 'pointermove',
    type,
  } as unknown as PointerEvent;
}

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map<string, Set<keyof NodeComponents>>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

function addFrame(
  graph: Graph,
  id: string,
  width: number,
  layout: Partial<FlexLayout>,
): void {
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width, height: 40, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, ...layout },
      },
    }),
    id,
  });
}

function addRect(graph: Graph, id: string, parentId: string, width = 50) {
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width, height: 20, rotation: 0 },
      }),
      id,
    },
    parentId,
  );
}

/** Settle the initial layout exactly as the running editor would. */
function settle(graph: Graph, ctx: SharedEngineContext): SceneGeometrySystem {
  const system = new SceneGeometrySystem();
  system.init(ctx);
  system.update(emptyDirty());
  return system;
}

function local(ctx: SharedEngineContext, id: string) {
  const { x, y, width, height } =
    ctx.localScene.getEffectiveNode(id)!.components.transform;
  return { x, y, width, height };
}

/** Preview override of `id` (parents here sit at world 0,0 → local == transport). */
function preview(getPresence: () => Presence | null, id: string) {
  const t = getPresence()?.overrides.get(id)?.transform;
  return t && { x: t.x, y: t.y, width: t.width, height: t.height };
}

function drag(
  t: TransformInteraction,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  expect(t.onPointerDown(ptr('pointerdown', from.x, from.y), from, RECT)).toBe(
    true,
  );
  t.onPointerMove(ptr('pointermove', to.x, to.y), to, RECT);
}

describe('TransformInteraction — auto-layout reflows live during resize', () => {
  it('wraps children onto a new row mid-drag, and the preview equals the commit', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      wrap: true,
      counterAxis: { mode: 'auto', gap: 10 },
    });
    for (const id of ['a', 'b', 'c']) addRect(graph, id, 'f');
    const { ctx, commit, getPresence } = makeCtx(graph, new Set(['f']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'c')).toMatchObject({ x: 130, y: 10 });
    expect(graph.getNode('c')!.components.transform.x).toBe(0);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 200, y: 20 }, { x: 140, y: 20 });

    // Mid-drag: c no longer fits on the first row and wraps onto the second.
    expect(preview(getPresence, 'f')).toMatchObject({ width: 140 });
    expect(preview(getPresence, 'c')).toMatchObject({ x: 10, y: 40 });
    const previewed = ['f', 'a', 'b', 'c'].map((id) => [
      id,
      preview(getPresence, id) ?? local(ctx, id),
    ]);

    await t.onPointerUp(ptr('pointerup', 140, 20));
    system.update(emptyDirty());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(getPresence()).toBeNull();
    for (const [id, box] of previewed) {
      expect(local(ctx, id as string)).toEqual(box);
    }
  });

  it('keeps an unrelated private layout out of the authored resize commit', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    addRect(graph, 'a', 'f');
    addFrame(graph, 'unrelated', 0, {});
    addRect(graph, 'other', 'unrelated');
    const before = graph.getNode('unrelated')!.components.transform;
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'unrelated').width).toBe(70);
    expect(graph.getNode('unrelated')!.components.transform).toEqual(before);
    const t = new TransformInteraction(ctx);
    drag(t, { x: 200, y: 20 }, { x: 240, y: 20 });
    expect(preview(getPresence, 'unrelated')).toBeUndefined();
    await t.onPointerUp(ptr('pointerup', 240, 20));
    system.update(emptyDirty());
    expect(local(ctx, 'f').width).toBe(240);
    expect(local(ctx, 'unrelated').width).toBe(70);
    expect(graph.getNode('unrelated')!.components.transform).toEqual(before);
    expect(graph.getNode('other')!.components.transform.x).toBe(0);
  });

  it('classifies a resize from private Hug width to canonical width as a resize, not the first click of a double click', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'hug', vertical: 'fixed' },
    });
    addRect(graph, 'a', 'f');
    const { ctx, commit, captureCreationProperties, getPresence } = makeCtx(
      graph,
      new Set(['f']),
    );
    const system = settle(graph, ctx);
    expect(local(ctx, 'f')).toMatchObject({ width: 70, height: 40 });
    expect(graph.getNode('f')!.components.transform.width).toBe(200);
    const t = new TransformInteraction(ctx);
    drag(t, { x: 70, y: 20 }, { x: 200, y: 20 });
    await t.onPointerUp(ptr('pointerup', 200, 20));
    system.update(emptyDirty());
    expect(
      graph.getNode('f')!.components.children!.flexLayout!.sizing.horizontal,
    ).toBe('fixed');
    expect(captureCreationProperties).toHaveBeenCalledTimes(1);
    expect(
      t.onPointerDown(ptr('pointerdown', 200, 20), { x: 200, y: 20 }, RECT),
    ).toBe(true);
    expect(getPresence()?.kind).toBe('resize');
    expect(commit).toHaveBeenCalledTimes(1);
    expect(
      graph.getNode('f')!.components.children!.flexLayout!.sizing.horizontal,
    ).toBe('fixed');
    await t.onPointerUp(ptr('pointercancel', 200, 20));
    system.destroy();
  });

  it('still treats two completed side-handle clicks as Resize to Hug', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    addRect(graph, 'a', 'f');
    const { ctx, commit, commitEditIntents, captureCreationProperties } =
      makeCtx(graph, new Set(['f']));
    const system = settle(graph, ctx);
    const t = new TransformInteraction(ctx);
    const point = { x: 200, y: 20 };
    expect(t.onPointerDown(ptr('pointerdown', 200, 20), point, RECT)).toBe(
      true,
    );
    await t.onPointerUp(ptr('pointerup', 200, 20));
    expect(commit).not.toHaveBeenCalled();
    expect(captureCreationProperties).not.toHaveBeenCalled();
    expect(t.onPointerDown(ptr('pointerdown', 200, 20), point, RECT)).toBe(
      true,
    );
    expect(commit).not.toHaveBeenCalled();
    expect(commitEditIntents).toHaveBeenCalledExactlyOnceWith('Resize to Hug', [
      createSetPropertyIntent(
        { kind: 'node', nodeId: 'f' },
        componentFieldTarget('children', [
          'flexLayout',
          'sizing',
          'horizontal',
        ] as const),
        'hug',
      ),
      createSetPropertyIntent(
        { kind: 'node', nodeId: 'f' },
        componentFieldTarget('children', [
          'flexLayout',
          'distribution',
          'mode',
        ] as const),
        'packed',
      ),
    ]);
    expect(
      graph.getNode('f')!.components.children!.flexLayout!.sizing.horizontal,
    ).toBe('hug');
    system.destroy();
  });

  it('fixes only the dragged axis, so a Hug height grows as children wrap', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      wrap: true,
      counterAxis: { mode: 'auto', gap: 10 },
    });
    for (const id of ['a', 'b', 'c']) addRect(graph, id, 'f');
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'f').height).toBe(40);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 200, y: 20 }, { x: 140, y: 20 });
    expect(preview(getPresence, 'c')).toMatchObject({ x: 10, y: 40 });
    expect(preview(getPresence, 'f')).toMatchObject({ width: 140, height: 70 });

    await t.onPointerUp(ptr('pointerup', 140, 20));
    system.update(emptyDirty());
    expect(graph.getNode('f')!.components.children!.flexLayout!.sizing).toEqual(
      { horizontal: 'fixed', vertical: 'hug' },
    );
    expect(local(ctx, 'f')).toMatchObject({ width: 140, height: 70 });
    expect(local(ctx, 'c')).toMatchObject({ x: 10, y: 40 });
  });

  it('keeps a Fill child Fill on the cross axis when only its main axis is dragged', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 300, {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    graph.updateComponent('f', 'transform', { height: 100 });
    addRect(graph, 'a', 'f');
    graph.updateComponent('a', 'layoutChild', {
      sizing: { horizontal: 'fill', vertical: 'fill' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    const { ctx, getPresence } = makeCtx(graph, new Set(['a']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'a')).toMatchObject({ width: 280, height: 80 });

    const t = new TransformInteraction(ctx);
    drag(t, { x: 290, y: 50 }, { x: 250, y: 50 });
    expect(preview(getPresence, 'a')).toMatchObject({ width: 240, height: 80 });

    await t.onPointerUp(ptr('pointerup', 250, 50));
    system.update(emptyDirty());
    expect(graph.getNode('a')!.components.layoutChild!.sizing).toEqual({
      horizontal: 'fixed',
      vertical: 'fill',
    });
    expect(local(ctx, 'a')).toMatchObject({ width: 240, height: 80 });
    expect(graph.getNode('a')!.components.transform.width).toBe(240);
  });

  it('shifts a sibling mid-drag when a group inside Auto Layout is scaled', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 0, {});
    graph.addNode(
      {
        ...createNode('group', {
          transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
        }),
        id: 'g',
      },
      'f',
    );
    addRect(graph, 'g1', 'g');
    addRect(graph, 'b', 'f');
    const { ctx, commit, getPresence } = makeCtx(graph, new Set(['g']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'g')).toMatchObject({ x: 10, width: 50 });
    expect(local(ctx, 'b').x).toBe(70);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 60, y: 20 }, { x: 80, y: 20 });
    expect(getPresence()?.kind).toBe('scale');
    expect(preview(getPresence, 'b')).toMatchObject({ x: 90, y: 10 });
    const previewed = ['f', 'g', 'b'].map((id) => [
      id,
      preview(getPresence, id) ?? local(ctx, id),
    ]);

    await t.onPointerUp(ptr('pointerup', 80, 20));
    system.update(emptyDirty());
    expect(commit).toHaveBeenCalledTimes(1);
    for (const [id, box] of previewed) {
      expect(local(ctx, id as string)).toEqual(box);
    }
  });

  it('re-centers children of a Hug frame mid-drag, previewing the Fixed transition', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 0, {
      alignment: { horizontal: 'center', vertical: 'start' },
    });
    addRect(graph, 'a', 'f');
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'f')).toMatchObject({ width: 70, height: 40 });

    const t = new TransformInteraction(ctx);
    drag(t, { x: 70, y: 20 }, { x: 170, y: 20 });

    // The drag owns the width (Hug → Fixed) and the child re-centers in it.
    expect(preview(getPresence, 'f')).toMatchObject({ width: 170 });
    expect(preview(getPresence, 'a')).toMatchObject({ x: 60, y: 10 });

    await t.onPointerUp(ptr('pointerup', 170, 20));
    system.update(emptyDirty());
    expect(
      graph.getNode('f')!.components.children!.flexLayout!.sizing.horizontal,
    ).toBe('fixed');
    expect(local(ctx, 'f').width).toBe(170);
    expect(graph.getNode('f')!.components.transform.width).toBe(170);
    expect(local(ctx, 'a')).toMatchObject({ x: 60, y: 10 });
  });

  it('stretches a Fill child mid-drag', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'fixed', vertical: 'hug' },
    });
    addRect(graph, 'a', 'f');
    graph.updateComponent('a', 'layoutChild', {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'a').width).toBe(180);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 200, y: 20 }, { x: 300, y: 20 });
    expect(preview(getPresence, 'a')).toMatchObject({ x: 10, width: 280 });

    await t.onPointerUp(ptr('pointerup', 300, 20));
    system.update(emptyDirty());
    expect(local(ctx, 'a')).toMatchObject({ x: 10, width: 280 });
  });

  it('shifts a sibling and grows a Hug parent when a child is resized', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 0, {});
    addRect(graph, 'a', 'f');
    addRect(graph, 'b', 'f');
    const { ctx, commit, getPresence } = makeCtx(graph, new Set(['a']));
    const system = settle(graph, ctx);
    expect(local(ctx, 'b').x).toBe(70);
    expect(local(ctx, 'f').width).toBe(130);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 60, y: 20 }, { x: 80, y: 20 });

    expect(preview(getPresence, 'a')).toMatchObject({ x: 10, width: 70 });
    expect(preview(getPresence, 'b')).toMatchObject({ x: 90, y: 10 });
    expect(preview(getPresence, 'f')).toMatchObject({ width: 150 });
    expect(getPresence()?.nodeIds).toEqual(
      expect.arrayContaining(['a', 'b', 'f']),
    );

    await t.onPointerUp(ptr('pointerup', 80, 20));
    system.update(emptyDirty());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(local(ctx, 'b')).toMatchObject({ x: 90, y: 10 });
    expect(local(ctx, 'f').width).toBe(150);
  });

  it('lifts a reflowed sibling into the parent-offset transport slot', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 0, {});
    graph.updateComponent('f', 'transform', { x: 100, y: 50 });
    addRect(graph, 'a', 'f');
    addRect(graph, 'b', 'f');
    const { ctx, getPresence } = makeCtx(graph, new Set(['a']));
    const system = settle(graph, ctx);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 160, y: 70 }, { x: 180, y: 70 });
    expect(preview(getPresence, 'b')).toMatchObject({ x: 190, y: 60 });
    expect(preview(getPresence, 'f')).toMatchObject({ x: 100, width: 150 });

    await t.onPointerUp(ptr('pointerup', 180, 70));
    system.update(emptyDirty());
    expect(local(ctx, 'b')).toMatchObject({ x: 90, y: 10 });
  });

  it('restores a sibling the reflow no longer moves once the drag returns', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 0, {});
    addRect(graph, 'a', 'f');
    addRect(graph, 'b', 'f');
    const { ctx, getPresence } = makeCtx(graph, new Set(['a']));
    settle(graph, ctx);

    const t = new TransformInteraction(ctx);
    drag(t, { x: 60, y: 20 }, { x: 80, y: 20 });
    expect(preview(getPresence, 'b')?.x).toBe(90);
    t.onPointerMove(ptr('pointermove', 60, 20), { x: 60, y: 20 }, RECT);
    expect(preview(getPresence, 'b')?.x).toBe(70);
    expect(preview(getPresence, 'f')?.width).toBe(130);
  });

  it('pointercancel discards the reflow preview and commits nothing', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 200, {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      wrap: true,
      counterAxis: { mode: 'auto', gap: 10 },
    });
    for (const id of ['a', 'b', 'c']) addRect(graph, id, 'f');
    const { ctx, commit, getPresence } = makeCtx(graph, new Set(['f']));
    settle(graph, ctx);
    const before = ['f', 'a', 'b', 'c'].map((id) => local(ctx, id));

    const t = new TransformInteraction(ctx);
    drag(t, { x: 200, y: 20 }, { x: 140, y: 20 });
    expect(preview(getPresence, 'c')).toMatchObject({ x: 10, y: 40 });
    await t.onPointerUp(ptr('pointercancel', 140, 20));

    expect(commit).not.toHaveBeenCalled();
    expect(getPresence()).toBeNull();
    expect(['f', 'a', 'b', 'c'].map((id) => local(ctx, id))).toEqual(before);
  });
});
