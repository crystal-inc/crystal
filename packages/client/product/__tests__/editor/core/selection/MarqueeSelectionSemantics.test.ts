import { describe, expect, it, vi } from 'vitest';
import {
  getNodeRotatedVisualBounds,
  SpatialIndex,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  nodeSceneTarget,
  resolveSceneTarget,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import {
  createSceneSelection,
  normalizeSceneSelection,
  removeSceneSelectionTarget,
} from '../../../../src/features/editor/core/selection/sceneSelection';
import type { SharedEngineContext } from '../../../../../../renderer/src/core/EnginePlugin';
import { MarqueeInteraction } from '../../../../../../renderer/src/interactions/gestures/MarqueeInteraction';
import { instanceAwareNodeBounds } from '@repo/renderer/selection';
import { reconcileSpatialIndex } from '../../../../../../renderer/src/systems/SpatialIndexSystem';
import type { CanvasStateProvider } from '../../../../../../renderer/src/types';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function add(
  graph: Graph,
  id: string,
  x: number,
  y: number,
  parentId?: string,
  kind: 'frame' | 'rect' = 'rect',
) {
  graph.addNode(
    {
      ...createNode(kind, {
        transform: { x, y, width: 100, height: 100, rotation: 0 },
      }),
      id,
    },
    parentId,
  );
}

/** Exercise the renderer against the same normalization used by Product. */
function setup(graph: Graph) {
  const components = createTestComponentIndex(graph, 'page');
  const spatialIndex = new SpatialIndex();
  let selection = createSceneSelection();
  const refresh = () =>
    reconcileSpatialIndex(
      graph,
      spatialIndex,
      new Set(['__all__']),
      instanceAwareNodeBounds({ pageId: 'page', graph, components }, (id) =>
        getNodeRotatedVisualBounds(graph, id),
      ),
    );
  refresh();
  const state = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => components,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getSelection: () => ({
      ...selection,
      hoveredTarget: null,
      dropTargetFrameId: null,
    }),
    clearSelection: () => {
      selection = createSceneSelection();
    },
    select: (
      targets: readonly SceneTarget[],
      preferredPrimaryKey?: SceneTargetKey | null,
    ) => {
      selection = normalizeSceneSelection(
        createSceneSelection(targets, preferredPrimaryKey),
        graph,
      );
    },
  } as unknown as CanvasStateProvider;
  const context = {
    state,
    spatialIndex,
    requestRender: vi.fn(),
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext;
  const marquee = new MarqueeInteraction(context);
  const rect = {} as DOMRect;
  const move = (point: Point) =>
    marquee.onPointerMove({} as PointerEvent, point, rect);
  const begin = (
    point: Point,
    prior: readonly SceneTarget[] = [],
    primaryKey?: SceneTargetKey,
  ) => {
    selection = normalizeSceneSelection(
      createSceneSelection(prior, primaryKey),
      graph,
    );
    marquee.onPointerDown(
      { shiftKey: prior.length > 0 } as PointerEvent,
      point,
      rect,
    );
  };
  return {
    components,
    spatialIndex,
    refresh,
    begin,
    move,
    selection: () => selection,
    // Simulate the authoritative selection pruning that follows a scene edit.
    prune: (target: SceneTarget) => {
      selection = removeSceneSelectionTarget(selection, target);
    },
    drag(bounds: Bounds, prior: readonly SceneTarget[] = []) {
      begin({ x: bounds.x, y: bounds.y }, prior);
      move({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
      marquee.onPointerUp({} as PointerEvent);
      return selection;
    },
  };
}

function instanceFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  graph.addNode(
    {
      ...createNode('frame', { componentVariant: { coordinates: {} } }),
      id: 'variant',
    },
    'set',
  );
  for (const id of ['a', 'b']) {
    graph.addNode(
      {
        ...createNode('rect', { componentLayer: { id: componentLayerId(id) } }),
        id,
      },
      'variant',
    );
  }
  graph.addNode({
    ...createNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: { properties: [] },
    }),
    id: 'instance',
  });
  const targets: SceneTarget[] = ['a', 'b'].map((id) => ({
    kind: 'instance-layer',
    instanceId: 'instance',
    layerPath: [componentLayerId(id)],
  }));
  return { graph, targets };
}

const empty = { x: 9000, y: 9000, width: 10, height: 10 };

describe('Marquee selection identity and ancestor acceptance', () => {
  it('retains two valid exact instance-layer siblings during Shift marquee', () => {
    const { graph, targets } = instanceFixture();
    const driver = setup(graph);
    for (const target of targets) {
      expect(
        resolveSceneTarget({
          pageId: 'page',
          graph,
          components: driver.components,
          target,
        }),
      ).toBeDefined();
    }
    expect(driver.drag(empty, targets)).toEqual(createSceneSelection(targets));
  });

  it('retains exact instance-layer siblings when Shift adds a concrete node', () => {
    const { graph, targets } = instanceFixture();
    add(graph, 'outside', 500, 500);
    const driver = setup(graph);
    const expected = [...targets, nodeSceneTarget('outside')];
    expect(
      driver.drag({ x: 505, y: 505, width: 10, height: 10 }, targets),
    ).toEqual(createSceneSelection(expected));
  });

  it('allows Shift to select deep siblings without promoting their unselected parent', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'root', 0, 0, undefined, 'frame');
    add(graph, 'group', 0, 0, 'root', 'frame');
    add(graph, 'a', 200, 0, 'group');
    add(graph, 'b', 400, 0, 'group');
    const driver = setup(graph);
    expect(
      driver.drag({ x: 405, y: 5, width: 10, height: 10 }, [
        nodeSceneTarget('a'),
      ]),
    ).toEqual(
      createSceneSelection([nodeSceneTarget('a'), nodeSceneTarget('b')]),
    );
  });

  it('keeps a previously selected parent when Shift hits its overflowing child', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'parent', 0, 0, undefined, 'frame');
    add(graph, 'child', 200, 0, 'parent');
    const driver = setup(graph);
    const bounds = { x: 205, y: 5, width: 10, height: 10 };
    expect(driver.spatialIndex.search(bounds)).not.toContain('parent');
    expect(driver.drag(bounds, [nodeSceneTarget('parent')])).toEqual(
      createSceneSelection([nodeSceneTarget('parent')]),
    );
  });

  it('selects an overflowing child when its unselected parent is outside the query', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'parent', 0, 0, undefined, 'frame');
    add(graph, 'child', 200, 0, 'parent');
    expect(setup(graph).drag({ x: 205, y: 5, width: 10, height: 10 })).toEqual(
      createSceneSelection([nodeSceneTarget('child')]),
    );
  });

  it('does not suppress a child when its candidate parent fails the precise predicate', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        effects: { effects: [{ type: 'blur', visible: true, radius: 150 }] },
      }),
      id: 'parent',
    });
    add(graph, 'child', 100, 100, 'parent');
    const driver = setup(graph);
    const bounds = { x: 105, y: 105, width: 10, height: 10 };
    expect(driver.spatialIndex.search(bounds)).toEqual(
      expect.arrayContaining(['parent', 'child']),
    );
    expect(driver.drag(bounds)).toEqual(
      createSceneSelection([nodeSceneTarget('child')]),
    );
  });

  it('preserves candidate order and primary when a child precedes its accepted parent', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'parent', 0, 0, undefined, 'frame');
    add(graph, 'child', 10, 10, 'parent');
    add(graph, 'other', 200, 0);
    const driver = setup(graph);
    const search = driver.spatialIndex.search.bind(driver.spatialIndex);
    const order = ['child', 'other', 'parent'];
    vi.spyOn(driver.spatialIndex, 'search').mockImplementation((bounds) =>
      search(bounds).sort((a, b) => order.indexOf(a) - order.indexOf(b)),
    );
    const selected = driver.drag({ x: -5, y: -5, width: 320, height: 130 });
    expect([...selected.targets.values()]).toEqual([
      nodeSceneTarget('other'),
      nodeSceneTarget('parent'),
    ]);
    expect(selected.primaryKey).toBe(sceneTargetKey(nodeSceneTarget('parent')));
  });

  it('preserves prior insertion order and primary when Shift finds no new hits', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'a', 0, 0);
    add(graph, 'b', 200, 0);
    const prior = [nodeSceneTarget('b'), nodeSceneTarget('a')];
    expect(setup(graph).drag(empty, prior)).toEqual(
      createSceneSelection(prior),
    );
  });

  it('preserves a non-last primary when Shift leaves the exact ordered selection unchanged', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'a', 0, 0);
    add(graph, 'b', 200, 0);
    const driver = setup(graph);
    const prior = [nodeSceneTarget('a'), nodeSceneTarget('b')];
    const primaryKey = sceneTargetKey(prior[0]!);
    driver.begin({ x: 9000, y: 9000 }, prior, primaryKey);
    driver.move({ x: 9010, y: 9010 });
    expect(driver.selection()).toEqual(createSceneSelection(prior, primaryKey));
  });

  it('restores the prior non-last primary after the Shift union grows and shrinks', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'a', 0, 0);
    add(graph, 'b', 200, 0);
    add(graph, 'new', 500, 500);
    const driver = setup(graph);
    const prior = [nodeSceneTarget('a'), nodeSceneTarget('b')];
    const primaryKey = sceneTargetKey(prior[0]!);
    driver.begin({ x: 490, y: 490 }, prior, primaryKey);
    driver.move({ x: 610, y: 610 });
    expect(driver.selection()).toEqual(
      createSceneSelection([...prior, nodeSceneTarget('new')]),
    );
    driver.move({ x: 495, y: 495 });
    expect(driver.selection()).toEqual(createSceneSelection(prior, primaryKey));
  });

  it('restores the prior primary after an added target is removed by live pruning', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'a', 0, 0);
    add(graph, 'b', 200, 0);
    add(graph, 'c', 500, 500);
    const driver = setup(graph);
    const prior = [nodeSceneTarget('a'), nodeSceneTarget('b')];
    const c = nodeSceneTarget('c');
    const primaryKey = sceneTargetKey(prior[0]!);
    driver.begin({ x: 490, y: 490 }, prior, primaryKey);
    driver.move({ x: 610, y: 610 });
    expect(driver.selection()).toEqual(createSceneSelection([...prior, c]));
    graph.removeNode('c');
    driver.prune(c);
    driver.refresh();
    // Pruning falls back to b, so equal target keys alone cannot skip the write.
    expect(driver.selection()).toEqual(createSceneSelection(prior));
    driver.move({ x: 620, y: 620 });
    expect(driver.selection()).toEqual(createSceneSelection(prior, primaryKey));
  });

  it('does not restore a deleted prior node on the next Shift marquee move', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'a', 0, 0);
    add(graph, 'b', 200, 0);
    const driver = setup(graph);
    const a = nodeSceneTarget('a');
    const b = nodeSceneTarget('b');
    driver.begin({ x: 9000, y: 9000 }, [a, b]);
    driver.move({ x: 9010, y: 9010 });
    graph.removeNode('a');
    driver.prune(a);
    driver.refresh();
    driver.move({ x: 9020, y: 9020 });
    expect(driver.selection()).toEqual(createSceneSelection([b]));
  });

  it('re-evaluates ancestry after a live reparent during the gesture', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'a', 0, 0, undefined, 'frame');
    add(graph, 'b', 200, 0);
    const driver = setup(graph);
    const a = nodeSceneTarget('a');
    const b = nodeSceneTarget('b');
    driver.begin({ x: 9000, y: 9000 }, [a, b]);
    driver.move({ x: 9010, y: 9010 });
    expect(driver.selection()).toEqual(createSceneSelection([a, b]));
    graph.moveNode('b', 'a');
    driver.refresh();
    driver.move({ x: 9020, y: 9020 });
    expect(driver.selection()).toEqual(createSceneSelection([a]));
  });

  it('restores a valid prior child when a previously hit parent leaves the marquee', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'parent', 0, 0, undefined, 'frame');
    add(graph, 'child', 200, 0, 'parent');
    const driver = setup(graph);
    const child = nodeSceneTarget('child');
    driver.begin({ x: -20, y: -20 }, [child]);
    driver.move({ x: 110, y: 110 });
    expect(driver.selection()).toEqual(
      createSceneSelection([nodeSceneTarget('parent')]),
    );
    driver.move({ x: -5, y: -5 });
    expect(driver.selection()).toEqual(createSceneSelection([child]));
  });

  it('drops a removed exact layer while retaining its still-valid sibling', () => {
    const { graph, targets } = instanceFixture();
    const driver = setup(graph);
    driver.begin({ x: 9000, y: 9000 }, targets);
    driver.move({ x: 9010, y: 9010 });
    graph.removeNode('a');
    driver.prune(targets[0]!);
    driver.refresh();
    driver.move({ x: 9020, y: 9020 });
    expect(driver.selection()).toEqual(createSceneSelection([targets[1]!]));
  });
});
