import { afterEach, describe, expect, it, vi } from 'vitest';
import * as geometry from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { getNodeRotatedVisualBounds, type Bounds } from '@repo/engine/geometry';
import { nodeSceneTarget } from '@repo/engine/scene';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import {
  reconcileSpatialIndex,
  settledSceneGraph,
} from '../../src/systems/SpatialIndexSystem';
import { drawnScene } from '../../src/rendering/helpers/presenceSceneGraph';
import {
  makeCanvas,
  makeHarness,
  down,
  shiftDown,
  move,
  primaryDown,
  primaryFlags,
  up,
} from './_selectionHarness';

const cleanups: (() => void)[] = [];
function releaseHarnesses(): void {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
}
afterEach(releaseHarnesses);

function flexLayout(direction: 'horizontal' | 'vertical', hug: boolean) {
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: {
      horizontal: hug ? ('hug' as const) : ('fixed' as const),
      vertical: hug ? ('hug' as const) : ('fixed' as const),
    },
    alignment: { horizontal: 'start' as const, vertical: 'start' as const },
    distribution: { mode: 'packed' as const, gap: 20 },
    padding: { top: 30, right: 30, bottom: 30, left: 30 },
  };
}

function fixture(
  options: {
    autoLayout?: boolean;
    direction?: 'horizontal' | 'vertical';
    aligned?: boolean;
    nested?: boolean;
    hug?: boolean;
    smallRoot?: boolean;
    extraChildren?: number;
  } = {},
) {
  const {
    autoLayout = true,
    direction = 'horizontal',
    aligned = false,
    nested = false,
    hug = false,
    smallRoot = false,
    extraChildren = 0,
  } = options;
  const graph = createStandaloneSceneGraph();
  const parent = createTestNode('frame', {
    transform: {
      x: 100,
      y: 100,
      width: smallRoot ? 100 : 400,
      height: smallRoot ? 100 : 400,
      rotation: 0,
    },
    children: {
      clipContent: false,
      ...(autoLayout ? { flexLayout: flexLayout(direction, hug) } : {}),
    },
  });
  graph.addNode(parent);
  const first = createTestNode(nested ? 'frame' : 'rect', {
    transform: {
      x: aligned ? 30 : 200,
      y: aligned ? 30 : 200,
      width: 50,
      height: 50,
      rotation: 0,
    },
  });
  graph.addNode(first, parent.id);
  const second = createTestNode('rect', {
    transform: {
      x: aligned && direction === 'horizontal' ? 100 : 30,
      y: aligned && direction === 'vertical' ? 100 : 30,
      width: 50,
      height: 50,
      rotation: 0,
    },
  });
  graph.addNode(second, parent.id);
  const leaf = nested
    ? createTestNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
      })
    : null;
  if (leaf) graph.addNode(leaf, first.id);
  graph.batchUpdate(() => {
    for (let i = 0; i < extraChildren; i++) {
      graph.addNode(
        createTestNode('rect', {
          transform: {
            x: 1000 + i * 70,
            y: 200,
            width: 50,
            height: 50,
            rotation: 0,
          },
        }),
        parent.id,
      );
    }
  });
  return { graph, parent, first, second, leaf, ...mountMarquee(graph) };
}

function mountMarquee(graph: ReturnType<typeof createStandaloneSceneGraph>) {
  const h = makeHarness(graph);
  const geometry = new SceneGeometrySystem();
  geometry.init(h.ctx);
  cleanups.push(() => geometry.destroy());
  geometry.update();
  // Match production: settled layout geometry is indexed; gestures stay separate.
  const syncIndex = () =>
    reconcileSpatialIndex(
      settledSceneGraph(graph, h.ctx.localScene),
      h.ctx.spatialIndex,
      new Set(['__all__']),
    );
  syncIndex();
  const handler = new SelectionHandler();
  handler.init(h.ctx);
  cleanups.push(() => handler.destroy());
  const canvas = makeCanvas();
  function visibleScene() {
    return drawnScene(
      graph,
      h.ctx.worldTransformCache,
      null,
      h.ctx.localScene,
      h.ctx.spatialIndex,
    );
  }
  async function drag(bounds: Bounds, shiftKey = false) {
    const start = (shiftKey ? shiftDown : down)(bounds.x, bounds.y);
    handler.onPointerDown(start, canvas);
    expect(handler.marquee).not.toBeNull();
    handler.onPointerMove(
      move(bounds.x + bounds.width, bounds.y + bounds.height),
      canvas,
    );
    expect(handler.marquee).not.toBeNull();
    const selected = new Set(h.selection.selectedIds);
    await handler.onPointerUp(
      up(bounds.x + bounds.width, bounds.y + bounds.height),
      canvas,
    );
    return selected;
  }
  return { h, handler, visibleScene, syncIndex, drag, canvas };
}
const partial: Bounds = { x: 80, y: 80, width: 70, height: 70 };

describe('MarqueeInteraction: effective Auto Layout geometry', () => {
  it.each(['horizontal', 'vertical'] as const)(
    'selects the visible child after real %s layout without changing saved positions',
    async (direction) => {
      const f = fixture({ direction });
      expect(f.graph.getNode(f.first.id)?.components.transform).toMatchObject({
        x: 200,
        y: 200,
      });
      expect(
        f.h.ctx.localScene.getEffectiveNode(f.first.id)?.components.transform,
      ).toMatchObject({ x: 30, y: 30 });
      expect(
        f.h.ctx.localScene.getEffectiveNode(f.second.id)?.components.transform,
      ).toMatchObject(
        direction === 'horizontal' ? { x: 100, y: 30 } : { x: 30, y: 100 },
      );
      expect(f.h.ctx.state.commit).not.toHaveBeenCalled();
      expect(await f.drag(partial)).toEqual(new Set([f.first.id]));
    },
  );

  it.each([false, true])(
    'selects the intersected child when canonical and visible geometry agree (auto=%s)',
    async (autoLayout) => {
      const f = fixture({ autoLayout, aligned: true });
      expect(await f.drag(partial)).toEqual(new Set([f.first.id]));
    },
  );

  it('indexes settled layout and filters candidates using visible geometry', async () => {
    const f = fixture();
    const scene = f.visibleScene();
    expect(f.h.ctx.spatialIndex.search(partial)).toContain(f.first.id);
    expect(scene.unindexed).toBeUndefined();
    expect(getNodeRotatedVisualBounds(scene.graph, f.first.id)).toMatchObject({
      x: 130,
      y: 130,
    });

    // Isolate narrow-phase geometry: no element can be lost by the index here.
    vi.spyOn(f.h.ctx.spatialIndex, 'search').mockReturnValue([
      f.parent.id,
      f.first.id,
      f.second.id,
    ]);
    expect(await f.drag(partial)).toEqual(new Set([f.first.id]));
  });

  it('selects the reflowed frame instead of drilling into its carried descendant', async () => {
    const f = fixture({ nested: true });
    expect(f.h.ctx.localScene.overriddenIds()).not.toContain(f.leaf!.id);
    expect(
      getNodeRotatedVisualBounds(f.visibleScene().graph, f.leaf!.id),
    ).toMatchObject({ x: 140, y: 140 });
    expect(await f.drag(partial)).toEqual(new Set([f.first.id]));
  });

  it('still selects a fully enclosed fixed-size root after layout', async () => {
    const f = fixture();
    expect(await f.drag({ x: 80, y: 80, width: 440, height: 440 })).toEqual(
      new Set([f.parent.id]),
    );
  });

  it('extends a prior selection using the visible child under Shift', async () => {
    const f = fixture();
    const other = createTestNode('rect', {
      transform: { x: 700, y: 400, width: 20, height: 20, rotation: 0 },
    });
    f.graph.addNode(other);
    f.h.ctx.state.select([nodeSceneTarget(other.id)], 'preview');
    expect(await f.drag(partial, true)).toEqual(
      new Set([other.id, f.first.id]),
    );
  });

  it('selects a Hug root when its visible box is enclosed but its saved box is not', async () => {
    const f = fixture({ hug: true });
    expect(
      f.h.ctx.localScene.getEffectiveNode(f.parent.id)?.components.transform,
    ).toMatchObject({ width: 180, height: 110 });
    expect(await f.drag({ x: 80, y: 80, width: 220, height: 150 })).toEqual(
      new Set([f.parent.id]),
    );
  });

  it('does not select a Hug root whose saved box fits but its visible box extends outside', async () => {
    const f = fixture({ hug: true, smallRoot: true });
    expect(
      f.h.ctx.localScene.getEffectiveNode(f.parent.id)?.components.transform,
    ).toMatchObject({ width: 180, height: 110 });
    expect(await f.drag({ x: 80, y: 80, width: 140, height: 140 })).toEqual(
      new Set([f.first.id, f.second.id]),
    );
  });

  it('refreshes a live marquee after preview, ancestor and layout changes', async () => {
    const f = fixture();
    f.handler.onPointerDown(down(80, 80), f.canvas);
    f.handler.onPointerMove(move(150, 150), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set([f.first.id]));

    const preview = f.h.ctx.localScene.forOwner(Symbol('layout-change'));
    preview.batch(() => {
      preview.overrideNode(f.first.id, { transform: { x: 250 } });
      preview.overrideNode(f.second.id, { transform: { x: 30 } });
    });
    f.handler.onPointerMove(move(151, 151), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set([f.second.id]));
    preview.clear();
    f.handler.onPointerMove(move(152, 152), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set([f.first.id]));

    f.graph.updateComponent(f.parent.id, 'transform', { x: 300 });
    f.handler.onPointerMove(move(153, 153), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set());
    f.graph.updateComponent(f.parent.id, 'transform', { x: 100 });
    f.handler.onPointerMove(move(154, 154), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set([f.first.id]));

    f.h.ctx.localScene.clearAll();
    f.syncIndex();
    f.handler.onPointerMove(move(155, 155), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set([f.second.id]));
    await f.handler.onPointerUp(up(155, 155), f.canvas);
  });

  it('does not rescan the page or reread overlay nodes on subsequent marquee moves', async () => {
    const f = fixture();
    f.handler.onPointerDown(down(80, 80), f.canvas);
    f.handler.onPointerMove(move(150, 150), f.canvas);
    const enumerate = vi.spyOn(f.graph, 'getAllNodes');
    const overlay = vi.spyOn(f.h.ctx.localScene, 'getEffectiveNode');
    for (let step = 1; step <= 20; step++) {
      f.handler.onPointerMove(
        move(150 + step / 100, 150 + step / 100),
        f.canvas,
      );
    }
    expect(f.h.selection.selectedIds).toEqual(new Set([f.first.id]));
    expect(enumerate).not.toHaveBeenCalled();
    expect(overlay).not.toHaveBeenCalled();
    await f.handler.onPointerUp(up(151, 151), f.canvas);
  });

  it('releases gesture subscriptions after pointerup', async () => {
    const f = fixture();
    const subscribe = f.h.ctx.localScene.subscribe.bind(f.h.ctx.localScene);
    const release = vi.fn<() => void>();
    vi.spyOn(f.h.ctx.localScene, 'subscribe').mockImplementation((listener) => {
      const unsubscribe = subscribe(listener);
      release.mockImplementation(unsubscribe);
      return release;
    });
    await f.drag(partial);
    expect(release).toHaveBeenCalledOnce();
  });

  it('keeps marquee work independent of 10,000 ordinary and reflowed children', async () => {
    const ordinary = fixture({
      autoLayout: false,
      aligned: true,
      extraChildren: 9_998,
    });
    const { graph, parent, first, second } = ordinary;
    try {
      expect(graph.getChildIds(parent.id)).toHaveLength(10_000);
      ordinary.h.ctx.localScene
        .forOwner(Symbol('single-preview'))
        .overrideNode(first.id, { transform: { x: 20 } });
      const enumerateOrdinary = vi.spyOn(graph, 'getAllNodes');
      expect(await ordinary.drag(partial)).toEqual(new Set([first.id]));
      expect(enumerateOrdinary).not.toHaveBeenCalled();
      releaseHarnesses();

      // The next gesture has new state, LocalScene, geometry and indexes.
      // Only the canonical nodes far from the marquee are shared.
      graph.batchUpdate(() => {
        graph.updateComponent(parent.id, 'children', {
          flexLayout: flexLayout('horizontal', false),
        });
        graph.updateComponent(first.id, 'transform', { x: 200, y: 200 });
        graph.updateComponent(second.id, 'transform', { x: 30 });
      });
      const f = mountMarquee(graph);
      expect(graph.getChildIds(parent.id)).toHaveLength(10_000);
      expect(graph.getNode(first.id)?.components.transform).toMatchObject({
        x: 200,
        y: 200,
      });
      expect(
        f.h.ctx.localScene.getEffectiveNode(first.id)?.components.transform,
      ).toMatchObject({ x: 30, y: 30 });
      f.handler.onPointerDown(down(80, 80), f.canvas);
      f.handler.onPointerMove(move(150, 150), f.canvas);
      expect(f.h.selection.selectedIds).toEqual(new Set([first.id]));
      const enumerate = vi.spyOn(graph, 'getAllNodes');
      const sourceNodes = vi.spyOn(graph, 'getNode');
      const overlay = vi.spyOn(f.h.ctx.localScene, 'getEffectiveNode');
      for (let step = 1; step <= 40; step++) {
        f.handler.onPointerMove(
          move(150 + step / 100, 150 + step / 100),
          f.canvas,
        );
      }
      expect(f.h.selection.selectedIds).toEqual(new Set([first.id]));
      expect(enumerate).not.toHaveBeenCalled();
      expect(sourceNodes).not.toHaveBeenCalled();
      expect(overlay).not.toHaveBeenCalled();
      await f.handler.onPointerUp(up(151, 151), f.canvas);
    } finally {
      releaseHarnesses();
      graph.destroy();
    }
  }, 30_000);

  it('reuses unchanged ordinary element bounds across marquee moves and refreshes after an edit', async () => {
    const f = fixture({ autoLayout: false, aligned: true });
    const bounds = vi.spyOn(geometry, 'getNodeVisualBounds');
    f.handler.onPointerDown(down(80, 80), f.canvas);
    f.handler.onPointerMove(move(150, 150), f.canvas);
    expect(f.h.selection.selectedIds).toEqual(new Set([f.first.id]));
    const firstReads = () =>
      bounds.mock.calls.filter(([, id]) => id === f.first.id).length;
    const initialReads = firstReads();
    expect(initialReads).toBeGreaterThan(0);
    for (let step = 1; step <= 10; step++) {
      f.handler.onPointerMove(move(150 + step / 100, 150), f.canvas);
    }
    expect(firstReads()).toBe(initialReads);
    f.graph.updateComponent(f.first.id, 'transform', { x: 250 });
    f.handler.onPointerMove(move(151, 150), f.canvas);
    expect(f.h.selection.selectedIds.has(f.first.id)).toBe(false);
    await f.handler.onPointerUp(up(151, 150), f.canvas);
    f.graph.updateComponent(f.first.id, 'transform', { x: 30 });
    expect(await f.drag(partial)).toEqual(new Set([f.first.id]));
    expect(firstReads()).toBeGreaterThan(initialReads);
  });

  it('keeps unchanged ordinary siblings reachable while rejecting a changed sibling at its old position', async () => {
    const f = fixture({ autoLayout: false, aligned: true });
    f.h.ctx.localScene
      .forOwner(Symbol('single-preview'))
      .overrideNode(f.first.id, {
        transform: { x: 250 },
      });
    expect(await f.drag({ x: 80, y: 80, width: 140, height: 70 })).toEqual(
      new Set([f.second.id]),
    );
  });
});

describe('Cmd/Ctrl marquee through the selection handler', () => {
  afterEach(releaseHarnesses);

  it('starts on a frame background and selects the nested layers it touches', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
      }),
      id: 'screen',
    });
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'card',
      },
      'screen',
    );
    for (const [id, x] of [
      ['dot', 10],
      ['dash', 60],
    ] as const)
      graph.addNode(
        {
          ...createTestNode('rect', {
            transform: { x, y: 10, width: 20, height: 20, rotation: 0 },
          }),
          id,
        },
        'card',
      );
    const { h, handler, canvas } = mountMarquee(graph);
    // A Cmd/Ctrl click there still selects the frame it landed on.
    handler.onPointerDown(primaryDown(20, 20), canvas);
    await handler.onPointerUp(up(20, 20), canvas);
    expect(new Set(h.selection.selectedIds)).toEqual(new Set(['screen']));
    h.selection.selectedIds.clear();
    // The press lands on the screen's empty background, outside the card.
    handler.onPointerDown(primaryDown(20, 20), canvas);
    expect(handler.marquee).not.toBeNull();
    handler.onPointerMove(
      new PointerEvent('pointermove', {
        clientX: 140,
        clientY: 140,
        button: 0,
        ...primaryFlags(),
      }),
      canvas,
    );
    expect(new Set(h.selection.selectedIds)).toEqual(new Set(['dot', 'dash']));
    await handler.onPointerUp(up(140, 140), canvas);
  });
});
