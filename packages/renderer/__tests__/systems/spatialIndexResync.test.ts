/**
 * SpatialIndexSystem: the whole-scene resync that follows `init`.
 *
 * `init` bulk-loads every box so the index answers queries before the first
 * frame, and the engine's first frame is a whole-scene resync. That frame
 * used to bulk-load every box again, every instance root resolved again,
 * though nothing but derived geometry can differ from the build `init` just
 * made. These tests hold the resync to the subtrees an overlay settles, and
 * hold its result to what a full rebuild produces.
 */
import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { SpatialIndex } from '@repo/engine/geometry';
import {
  LocalScene,
  type ComponentIndexChange,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  reconcileInsertionIndex,
  reconcileSpatialIndex,
  settledSceneGraph,
  SpatialIndexSystem,
} from '../../src/systems/SpatialIndexSystem';
import { instanceAwareNodeBounds } from '../../src/selection/projectSceneSelection';
import { ALL_SENTINEL } from '../../src/core/DirtyTracker';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';

const PAGE = 'page-1';

function dirty(nodes: readonly string[]): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set(nodes),
    nodeTouches: new Map(),
    viewport: true,
    selection: true,
    background: true,
    cursor: true,
    editing: true,
    tokens: true,
    presence: true,
  };
}

function frame(id: string, x: number, y: number, parentId?: string) {
  return {
    node: {
      ...createNode('frame', {
        transform: { x, y, width: 200, height: 200, rotation: 0 },
      }),
      id,
    },
    parentId,
  };
}

function scene() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id: 'set',
  });
  graph.updateComponent('set', 'componentSet', { defaultVariantId: 'variant' });
  graph.updateComponent('set', 'children', {});
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    },
    'set',
  );
  for (const { node, parentId } of [
    frame('board-a', 500, 0),
    frame('card-a', 10, 10, 'board-a'),
    frame('board-b', 1000, 0),
    frame('card-b', 20, 20, 'board-b'),
  ])
    graph.addNode(node, parentId);
  for (const [id, parentId] of [
    ['leaf-a', 'card-a'],
    ['leaf-b', 'card-b'],
  ] as const)
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
        }),
        id,
      },
      parentId,
    );
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 30, y: 30, width: 80, height: 40, rotation: 0 },
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
      id: 'instance',
    },
    'board-b',
  );
  return graph;
}

function setup() {
  const graph = scene();
  const index = createTestComponentIndex(graph, PAGE);
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  let componentReads = 0;
  const components = {
    subscribeComponentIndex: (
      listener: (change: ComponentIndexChange) => void,
    ) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as Record<string, unknown>;
  for (const [key, value] of Object.entries(index))
    components[key] =
      typeof value === 'function'
        ? (...args: unknown[]) => {
            componentReads += 1;
            return (value as (...a: unknown[]) => unknown).apply(index, args);
          }
        : value;
  const localScene = new LocalScene(graph);
  const spatialIndex = new SpatialIndex();
  const insertionIndex = new SpatialIndex();
  const writes = { spatial: 0, insertion: 0 };
  for (const [name, target] of [
    ['spatial', spatialIndex],
    ['insertion', insertionIndex],
  ] as const)
    for (const method of [
      'update',
      'insert',
      'remove',
      'bulkLoad',
      'bulkLoadKeeping',
    ] as const) {
      if (typeof target[method] !== 'function') continue;
      const original = (target[method] as (...a: unknown[]) => void).bind(
        target,
      );
      (target as unknown as Record<string, unknown>)[method] = (
        ...args: unknown[]
      ) => {
        writes[name] += 1;
        original(...args);
      };
    }
  const context = {
    state: {
      getGraph: () => graph,
      getActivePageId: () => PAGE,
      getComponentIndex: () => components as unknown as ComponentIndexReader,
    },
    localScene,
    spatialIndex,
    insertionIndex,
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    dirtyTracker: { markNode: () => {} },
    requestRender: () => {},
  } as unknown as SharedEngineContext;
  const system = new SpatialIndexSystem();
  system.init(context);
  return {
    graph,
    localScene,
    system,
    spatialIndex,
    insertionIndex,
    writes,
    reads: () => componentReads,
    notifyComponents: (change: Partial<ComponentIndexChange> = {}) => {
      for (const listener of [...listeners])
        listener({
          pageId: PAGE,
          componentSetIds: new Set(['set']),
          ...change,
        });
    },
    resetCounts: () => {
      writes.spatial = 0;
      writes.insertion = 0;
      componentReads = 0;
    },
    components: components as unknown as ComponentIndexReader,
  };
}

/** Every stored box, exactly: the comparison a full rebuild must pass. */
function contents(index: SpatialIndex) {
  const items = (
    index as unknown as {
      items: Map<
        string,
        { minX: number; minY: number; maxX: number; maxY: number }
      >;
    }
  ).items;
  return new Map(
    [...items].map(([id, box]) => [
      id,
      [box.minX, box.minY, box.maxX, box.maxY],
    ]),
  );
}

/** What a whole-scene rebuild of the current settled scene stores. */
function rebuilt(fixture: ReturnType<typeof setup>) {
  const settled = settledSceneGraph(fixture.graph, fixture.localScene);
  const spatial = new SpatialIndex();
  reconcileSpatialIndex(
    settled,
    spatial,
    new Set([ALL_SENTINEL]),
    instanceAwareNodeBounds(
      { pageId: PAGE, graph: settled, components: fixture.components },
      (id) => getNodeRotatedVisualBounds(settled, id),
    ),
  );
  const insertion = new SpatialIndex();
  reconcileInsertionIndex(settled, insertion, new Set([ALL_SENTINEL]));
  return { spatial: contents(spatial), insertion: contents(insertion) };
}

describe('SpatialIndexSystem resync after init', () => {
  it('re-derives nothing when nothing has moved since init built the index', () => {
    const fixture = setup();
    fixture.resetCounts();
    fixture.system.update(dirty([ALL_SENTINEL]));
    expect(fixture.writes).toEqual({ spatial: 0, insertion: 0 });
    expect(fixture.reads()).toBe(0);
    expect(contents(fixture.spatialIndex)).toEqual(rebuilt(fixture).spatial);
    fixture.system.destroy();
  });

  it('re-derives only the subtree derived geometry settles, to the full rebuild', () => {
    const fixture = setup();
    fixture.localScene
      .forOwner(Symbol('derived'), { role: 'derived-background' })
      .overrideNode('card-a', {
        transform: { x: 40, y: 60, width: 300, height: 90 },
      } as never);
    fixture.resetCounts();
    fixture.system.update(dirty([ALL_SENTINEL]));
    // card-a and leaf-a, in each index that holds them: nothing on board-b,
    // and so no instance resolved.
    expect(fixture.writes.spatial).toBe(2);
    expect(fixture.reads()).toBe(0);
    const expected = rebuilt(fixture);
    expect(contents(fixture.spatialIndex)).toEqual(expected.spatial);
    expect(contents(fixture.insertionIndex)).toEqual(expected.insertion);
    fixture.system.destroy();
  });

  it('rebuilds everything once an edit or a component change preceded the resync', () => {
    const edited = setup();
    edited.graph.updateComponent('leaf-b', 'transform', { x: 50 });
    edited.resetCounts();
    edited.system.update(dirty([ALL_SENTINEL]));
    expect(edited.reads()).toBeGreaterThan(0);
    expect(contents(edited.spatialIndex)).toEqual(rebuilt(edited).spatial);
    edited.system.destroy();

    const changed = setup();
    changed.notifyComponents();
    changed.resetCounts();
    changed.system.update(dirty([ALL_SENTINEL]));
    expect(changed.reads()).toBeGreaterThan(0);
    changed.system.destroy();
  });
});

describe('SpatialIndexSystem and repaints', () => {
  const touching = (id: string, ...components: (keyof NodeComponents)[]) => ({
    ...dirty([id]),
    nodeTouches: new Map([[id, new Set(components)]]),
  });

  it('moves no box for new fills, and every box for anything more', () => {
    const fixture = setup();
    fixture.system.update(dirty([ALL_SENTINEL]));
    fixture.resetCounts();
    // A layer of a component: its instances keep their boxes too.
    for (const id of ['variant', 'leaf-a', 'instance'])
      fixture.system.update(touching(id, 'fills'));
    expect(fixture.writes).toEqual({ spatial: 0, insertion: 0 });
    expect(fixture.reads()).toBe(0);

    fixture.graph.updateComponent('card-a', 'transform', { x: 70 });
    fixture.system.update(touching('card-a', 'fills', 'transform'));
    fixture.graph.updateComponent('leaf-b', 'transform', { width: 90 });
    // Without its components, a change can be anything.
    fixture.system.update(dirty(['leaf-b']));
    const expected = rebuilt(fixture);
    expect(contents(fixture.spatialIndex)).toEqual(expected.spatial);
    expect(contents(fixture.insertionIndex)).toEqual(expected.insertion);
    fixture.system.destroy();
  });

  it('keeps the build of init through a component that was only repainted', () => {
    const resolvedAfter = (change: Partial<ComponentIndexChange>) => {
      const fixture = setup();
      fixture.notifyComponents(change);
      fixture.resetCounts();
      fixture.system.update(dirty([ALL_SENTINEL]));
      fixture.system.destroy();
      return fixture.reads() > 0;
    };
    const nodeIds = new Set(['variant']);
    const touched = (...components: (keyof NodeComponents)[]) =>
      new Map([['variant', new Set(components)]]);
    expect(resolvedAfter({ nodeIds, touched: touched('fills') })).toBe(false);
    expect(
      resolvedAfter({ nodeIds, touched: touched('fills', 'transform') }),
    ).toBe(true);
    expect(resolvedAfter({ nodeIds })).toBe(true);
    expect(
      resolvedAfter({
        nodeIds: new Set(['variant', 'set']),
        touched: touched('fills'),
      }),
    ).toBe(true);
    expect(
      resolvedAfter({
        nodeIds,
        touched: touched('fills'),
        dependentInstances: [],
      }),
    ).toBe(true);
  });
});
