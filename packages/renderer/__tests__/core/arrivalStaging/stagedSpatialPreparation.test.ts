/**
 * The spatial index prepares a landing's boxes ahead of its reveal. What
 * reaches the index at the reveal must be the landing as it stands then:
 * a node added under a member after preparation is indexed too, and a change
 * that moves no box (a rename) keeps the prepared boxes.
 */
import { describe, expect, it } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { LocalScene, type ComponentIndexReader } from '@repo/engine/scene';
import {
  SpatialIndex,
  getNodeRotatedVisualBounds,
  type Bounds,
} from '@repo/engine/geometry';
import { SpatialIndexSystem } from '../../../src/systems/SpatialIndexSystem';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { DirtyFlags } from '../../../src/types';
import { createStagingHarness } from './_stagingHarness';

function setup(geometry?: (localScene: LocalScene, flags: DirtyFlags) => void) {
  const graph = createStandaloneSceneGraph();
  const spatialIndex = new SpatialIndex();
  const insertionIndex = new SpatialIndex();
  const components = createTestComponentIndex(graph, 'page');
  const localScene = new LocalScene(graph);
  const context = {
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'page',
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
  const harness = createStagingHarness(graph, {
    threshold: 1000,
    sliceNodes: 20,
    onSystems: (flags) => {
      geometry?.(localScene, flags);
      system.update(flags);
    },
  });
  context.staging = harness.staging;
  system.init(context);
  return { graph, harness, system, spatialIndex };
}

/** A held landing: a frame with a nested frame and 30 rects, prepared. */
async function preparedLanding(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  harness: ReturnType<typeof createStagingHarness>,
  addContent?: (parentId: string) => void,
  parentId: string | null = null,
) {
  const scope = harness.staging.beginLanding({
    pageId: 'page',
    holdReveal: true,
  });
  const root = createNode('frame', {
    transform: { x: 100, y: 100, width: 400, height: 400 },
    children: { clipContent: false },
  });
  scope.claim([root.id]);
  graph.addNode(root, parentId);
  const inner = createNode('frame', {
    transform: { x: 50, y: 50, width: 200, height: 200 },
    children: { clipContent: false },
  });
  graph.addNode(inner, root.id);
  for (let i = 0; i < 30; i += 1)
    graph.addNode(
      createNode('rect', {
        transform: { x: i * 5, y: 10, width: 4, height: 4 },
      }),
      inner.id,
    );
  addContent?.(inner.id);
  harness.frame();
  scope.end();
  let ready: boolean | null = null;
  scope.ready.then((value) => (ready = value));
  for (let i = 0; i < 40 && ready === null; i += 1) {
    harness.frame();
    await Promise.resolve();
  }
  expect(ready).toBe(true);
  return { scope, root, inner };
}

function preparedOf(system: SpatialIndexSystem) {
  // The prepared work is private; read it to show it survived.
  return (system as unknown as { preparedLandings: Map<number, unknown> })
    .preparedLandings;
}

interface PreparedView {
  readonly reads: Map<string, unknown>;
}

/** Counts the boxes the system derives for prepared landings from now on. */
function countDerivations(system: SpatialIndexSystem) {
  const counter = { count: 0, walks: 0 };
  const target = system as unknown as {
    revealBounds: (graph: unknown) => {
      settled: unknown;
      bounds: (id: string) => unknown;
    };
  };
  const original = target.revealBounds.bind(system);
  target.revealBounds = (graph) => {
    counter.walks += 1;
    const result = original(graph);
    return {
      ...result,
      bounds: (id: string) => {
        counter.count += 1;
        return result.bounds(id);
      },
    };
  };
  return counter;
}

function expectIndexed(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  spatialIndex: SpatialIndex,
  id: string,
): void {
  const expected: Bounds = getNodeRotatedVisualBounds(graph, id);
  const centre = {
    x: expected.x + expected.width / 2,
    y: expected.y + expected.height / 2,
    width: 0,
    height: 0,
  };
  expect(spatialIndex.has(id)).toBe(true);
  expect(spatialIndex.search(centre)).toContain(id);
}

describe('a landing prepared for the spatial index', () => {
  it('indexes a node added under a member after preparation', async () => {
    const { graph, harness, system, spatialIndex } = setup();
    const { scope, root, inner } = await preparedLanding(graph, harness);
    const before = [...preparedOf(system).values()][0];
    const late = createNode('rect', {
      transform: { x: 150, y: 150, width: 20, height: 20 },
    });
    graph.addNode(late, inner.id);
    const lateChild = createNode('frame', {
      transform: { x: 10, y: 10, width: 30, height: 30 },
      children: { clipContent: false },
    });
    graph.addNode(lateChild, root.id);
    const grandchild = createNode('rect', {
      transform: { x: 5, y: 5, width: 6, height: 6 },
    });
    graph.addNode(grandchild, lateChild.id);
    harness.frame();
    expect(harness.staging.isStaged(late.id)).toBe(true);
    // Appended to the prepared work, not prepared again.
    expect([...preparedOf(system).values()][0]).toBe(before);
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    for (const id of [root.id, inner.id, late.id, lateChild.id, grandchild.id])
      expectIndexed(graph, spatialIndex, id);
    // Every node of the page, and nothing else.
    expect(spatialIndex.size).toBe(graph.getAllNodes().size);
    system.destroy();
    harness.dispose();
  });

  it('leaves out of the reveal what a departure took off the canvas meanwhile', async () => {
    const { graph, harness, system, spatialIndex } = setup();
    const { scope, root, inner } = await preparedLanding(graph, harness);
    const departure = harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [inner.id],
    });
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    expectIndexed(graph, spatialIndex, root.id);
    for (const id of [inner.id, ...graph.getChildIds(inner.id)])
      expect(spatialIndex.has(id)).toBe(false);
    departure.end();
    harness.frame();
    expectIndexed(graph, spatialIndex, inner.id);
    expect(spatialIndex.size).toBe(graph.getAllNodes().size);
    system.destroy();
    harness.dispose();
  });

  it('keeps the prepared boxes through a rename of a staged root', async () => {
    const { graph, harness, system, spatialIndex } = setup();
    const { scope, root } = await preparedLanding(graph, harness);
    const before = [...preparedOf(system).values()][0];
    expect(before).toBeDefined();
    graph.updateNode(root.id, { name: 'Imported page' });
    harness.frame();
    expect([...preparedOf(system).values()][0]).toBe(before);
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    expectIndexed(graph, spatialIndex, root.id);
    expect(spatialIndex.size).toBe(graph.getAllNodes().size);
    system.destroy();
    harness.dispose();
  });

  it('derives again only the boxes a member that moves, resizes or hides can move', async () => {
    for (const change of [
      (graph: ReturnType<typeof createStandaloneSceneGraph>, id: string) =>
        graph.updateComponent(id, 'transform', { x: 900 }),
      (graph: ReturnType<typeof createStandaloneSceneGraph>, id: string) =>
        graph.updateComponent(id, 'transform', { width: 999 }),
      (graph: ReturnType<typeof createStandaloneSceneGraph>, id: string) =>
        graph.updateComponent(id, 'appearance', { visible: false }),
    ]) {
      const { graph, harness, system, spatialIndex } = setup();
      const { scope, root, inner } = await preparedLanding(graph, harness);
      const before = [...preparedOf(system).values()][0] as PreparedView;
      const rootRead = before.reads.get(root.id);
      const derived = countDerivations(system);
      change(graph, inner.id);
      harness.frame();
      // The same prepared work: the frame and the 30 rects under it derive
      // again, the root above it stands.
      expect([...preparedOf(system).values()][0]).toBe(before);
      expect(derived.count).toBe(31);
      expect(before.reads.get(root.id)).toBe(rootRead);
      scope.release();
      harness.settle();
      expectIndexed(graph, spatialIndex, graph.getChildIds(inner.id)[0]!);
      const box = getNodeRotatedVisualBounds(graph, inner.id);
      const hits = spatialIndex.search({ ...box, width: 0, height: 0 });
      expect(hits).toContain(inner.id);
      expect(spatialIndex.size).toBe(graph.getAllNodes().size);
      system.destroy();
      harness.dispose();
    }
  });

  it('reveals a member at the size geometry settled after its change', async () => {
    let edited: string | null = null;
    const owner = Symbol('geometry');
    const { graph, harness, system, spatialIndex } = setup(
      (localScene, flags) => {
        if (edited === null || !flags.nodes.has(edited)) return;
        // What Scene Geometry does with a text whose content changed.
        localScene
          .forOwner(owner, { role: 'derived-background' })
          .overrideNode(edited, { transform: { width: 65 } });
        flags.nodeTouches.get(edited)?.add('transform');
      },
    );
    const { scope, inner } = await preparedLanding(graph, harness);
    const member = graph.getChildIds(inner.id)[0]!;
    edited = member;
    graph.updateComponent(member, 'appearance', { opacity: 0.5 });
    harness.frame();
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    // It starts at 150, 160; a click near its new right edge finds it.
    const click = { x: 210, y: 162, width: 0, height: 0 };
    expect(spatialIndex.search(click)).toContain(member);
    expect(spatialIndex.size).toBe(graph.getAllNodes().size);
    system.destroy();
    harness.dispose();
  });

  it('reveals a landing where geometry moved the frame around it', async () => {
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 900, height: 900 },
      children: { clipContent: false },
    });
    let moved = false;
    const owner = Symbol('geometry');
    const { graph, harness, system, spatialIndex } = setup(
      (localScene, flags) => {
        if (!moved || !flags.nodes.has(parent.id)) return;
        localScene
          .forOwner(owner, { role: 'derived-background' })
          .overrideNode(parent.id, { transform: { y: 500 } });
        flags.nodeTouches.get(parent.id)?.add('transform');
      },
    );
    graph.addNode(parent, null);
    harness.frame();
    const { scope, root } = await preparedLanding(
      graph,
      harness,
      undefined,
      parent.id,
    );
    moved = true;
    graph.updateComponent(parent.id, 'appearance', { opacity: 0.5 });
    harness.frame();
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    // The landing's root stands at 100, 100 inside the frame.
    const at = (y: number) =>
      spatialIndex.search({ x: 110, y, width: 0, height: 0 });
    expect(at(610)).toContain(root.id);
    expect(at(110)).not.toContain(root.id);
    system.destroy();
    harness.dispose();
  });

  it('derives its instances again only for a change inside a component set', async () => {
    const { graph, harness, system } = setup();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 2000, y: 0, width: 400, height: 400 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
          componentVariant: { coordinates: {} },
        }),
        id: 'variant',
      },
      'set',
    );
    const part = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40 },
    });
    graph.addNode(part, 'variant');
    harness.frame();
    const { scope, inner } = await preparedLanding(graph, harness, (parent) => {
      for (let i = 0; i < 5; i += 1)
        graph.addNode(
          createInstanceNode({
            transform: {
              x: i * 10,
              y: 0,
              width: 300,
              height: 300,
              rotation: 0,
            },
            componentSetId: 'set',
            variantId: 'variant',
          }),
          parent,
        );
    });
    expect(inner).toBeDefined();
    const derived = countDerivations(system);
    // A peer typing elsewhere: nothing an instance draws from.
    graph.addNode(
      createNode('rect', { transform: { x: 0, y: 0, width: 5, height: 5 } }),
      null,
    );
    harness.frame();
    expect(derived.count).toBe(0);
    graph.updateComponent(part.id, 'transform', { width: 80 });
    harness.frame();
    expect(derived.count).toBe(5);
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    system.destroy();
    harness.dispose();
  });

  it('costs no derivation while a prepared landing holds still', async () => {
    const { graph, harness, system } = setup();
    const { scope } = await preparedLanding(graph, harness);
    const derived = countDerivations(system);
    // A change outside the landing, then quiet frames.
    graph.addNode(
      createNode('rect', { transform: { x: 0, y: 0, width: 5, height: 5 } }),
      null,
    );
    for (let i = 0; i < 5; i += 1) harness.frame();
    expect(derived.count).toBe(0);
    expect(derived.walks).toBe(0);
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    system.destroy();
    harness.dispose();
  });
});

it('keeps a departing child out of picking until release, then indexes a survivor at its new position', () => {
  const { graph, harness, system, spatialIndex } = setup();
  try {
    const root = createNode('frame', {
      transform: { x: 50, y: 50, width: 400, height: 400 },
      children: { clipContent: false },
    });
    const survivor = createNode('frame', {
      transform: { x: 100, y: 100, width: 40, height: 40 },
      children: { clipContent: false },
    });
    graph.addNode(root);
    graph.addNode(survivor, root.id);
    harness.frame();
    expectIndexed(graph, spatialIndex, survivor.id);

    const departure = harness.staging.beginDeparture({
      pageId: 'page',
      rootIds: [root.id],
    });
    harness.frame();
    graph.moveNode(survivor.id, null);
    graph.updateComponent(survivor.id, 'transform', { x: 900, y: 900 });
    graph.removeNode(root.id);
    harness.frame();
    expect(harness.staging.isStaged(survivor.id)).toBe(true);
    expect(spatialIndex.has(survivor.id)).toBe(false);
    const wireId = harness.serializer.internedId(survivor.id)!;
    expect(harness.pool.get(wireId)?.visible).toBe(false);

    departure.end();
    harness.frame();
    expectIndexed(graph, spatialIndex, survivor.id);
    expect(harness.pool.get(wireId)?.visible).toBe(true);
  } finally {
    harness.dispose();
    system.destroy();
    graph.destroy();
  }
});
