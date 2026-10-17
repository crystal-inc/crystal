import { describe, expect, it } from 'vitest';
import {
  SpatialIndex,
  WorldTransformCache,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { findCanvasInsertionTarget } from '../../../src/render-core/chrome/AutoLayoutInsertionPreview';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import {
  reconcileInsertionIndex,
  settledSceneGraph,
} from '../../../src/systems/SpatialIndexSystem';

function fixture() {
  const graph = createStandaloneSceneGraph();
  const back = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 180, height: 150 },
  });
  const front = createTestNode('frame', {
    transform: { x: 75, y: 35, width: 180, height: 150 },
  });
  const nested = createTestNode('frame', {
    transform: { x: 20, y: 20, width: 75, height: 65 },
  });
  const rotated = createTestNode('frame', {
    transform: { x: 310, y: 35, width: 130, height: 100, rotation: 45 },
  });
  const rotatedChild = createTestNode('frame', {
    transform: { x: 5, y: 5, width: 20, height: 20 },
  });
  const layout = createTestNode('frame', {
    transform: { x: 480, y: 20, width: 150, height: 120 },
    children: { flexLayout: DEFAULT_FLEX_LAYOUT },
  });
  graph.addNode(back);
  graph.addNode(front);
  graph.addNode(nested, front.id);
  graph.addNode(rotated);
  graph.addNode(rotatedChild, rotated.id);
  graph.addNode(layout);
  const insertionIndex = new SpatialIndex();
  reconcileInsertionIndex(graph, insertionIndex, new Set(['__all__']));
  const localScene = new LocalScene(graph);
  const context = {
    insertionIndex,
    insertionIndexGraph: graph,
    insertionIndexVersion: graph.getVersion(),
    state: { getGraph: () => graph },
    localScene,
    worldTransformCache: new WorldTransformCache(),
    presence: { getLocalPresence: () => null },
  } as unknown as SharedEngineContext;
  const linearContext = {
    ...context,
    insertionIndex: undefined,
  } as unknown as SharedEngineContext;
  return {
    graph,
    context,
    linearContext,
    localScene,
    front,
    nested,
    rotated,
    rotatedChild,
    layout,
  };
}

function expectParity(
  setup: ReturnType<typeof fixture>,
  options: {
    excluded?: ReadonlySet<string>;
    draggedBounds?: Bounds;
    pointTolerance?: number;
  } = {},
) {
  const projected = effectiveSceneGraph(setup.graph, setup.localScene);
  for (let y = -30; y <= 190; y += 11) {
    for (let x = -30; x <= 670; x += 13) {
      const point: Point = { x, y };
      expect(
        findCanvasInsertionTarget(setup.context, projected, point, options),
        `indexed insertion differs from full traversal at ${x},${y}`,
      ).toBe(
        findCanvasInsertionTarget(
          setup.linearContext,
          projected,
          point,
          options,
        ),
      );
    }
  }
}

describe('indexed canvas insertion', () => {
  it('preserves exact depth, stacking and affine rules for points and dragged bounds', () => {
    const setup = fixture();
    expectParity(setup);
    expect(
      findCanvasInsertionTarget(
        setup.context,
        effectiveSceneGraph(setup.graph, setup.localScene),
        { x: 320, y: 50 },
      ),
    ).toBe(setup.rotatedChild.id);
    expectParity(setup, { pointTolerance: 12 });
    expectParity(setup, {
      draggedBounds: { x: 60, y: 30, width: 125, height: 90 },
      excluded: new Set([setup.front.id]),
    });
    expectParity(setup, {
      draggedBounds: { x: 370, y: 50, width: 180, height: 120 },
    });
  });

  it('still finds containers moved by an uncommitted preview and their descendants', () => {
    const setup = fixture();
    const owner = setup.localScene.forOwner('insertion-test');
    owner.overrideNode(setup.front.id, { transform: { x: 260 } });
    owner.addGhost(
      createTestNode('frame', {
        transform: { x: 635, y: 55, width: 80, height: 75 },
      }),
      null,
    );
    expectParity(setup);
    expectParity(setup, {
      draggedBounds: { x: 260, y: 25, width: 155, height: 90 },
      excluded: new Set([setup.rotated.id]),
    });
    owner.clear();
  });

  it('uses the current graph after a commit arrives before the index update', () => {
    const setup = fixture();
    const added = createTestNode('frame', {
      transform: { x: 720, y: 10, width: 80, height: 80 },
    });
    setup.graph.addNode(added);
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    expect(
      findCanvasInsertionTarget(setup.context, projected, { x: 750, y: 40 }),
    ).toBe(added.id);
  });

  it('reindexes nested targets when only their parent is marked dirty', () => {
    const setup = fixture();
    setup.graph.updateComponent(setup.front.id, 'transform', { x: 800 });
    reconcileInsertionIndex(
      setup.graph,
      setup.context.insertionIndex,
      new Set([setup.front.id]),
    );
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    expectParity(setup);
    expect(
      findCanvasInsertionTarget(
        setup.context,
        effectiveSceneGraph(setup.graph, setup.localScene),
        { x: 830, y: 65 },
      ),
    ).toBe(setup.nested.id);
  });

  it('does not walk unrelated roots on each pointer movement', () => {
    const setup = fixture();
    for (let i = 0; i < 1_000; i++) {
      setup.graph.addNode(createTestNode('rect', {
        transform: { x: 2_000 + i * 12, y: 0, width: 10, height: 10 },
      }));
    }
    reconcileInsertionIndex(setup.graph, setup.context.insertionIndex, new Set(['__all__']));
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    let reads = 0;
    const counted = Object.assign(Object.create(projected) as typeof projected, {
      getNode: (id: string) => {
        reads++;
        return projected.getNode(id);
      },
    });
    expect(findCanvasInsertionTarget(setup.context, counted, { x: 100, y: 60 }))
      .toBe(setup.nested.id);
    expect(reads).toBeLessThan(20);
  });

  it('searches derived background geometry through the index, not per move', () => {
    const setup = fixture();
    const frames = Array.from({ length: 100 }, (_, i) => {
      const frame = createTestNode('frame', {
        transform: { x: 2_000 + i * 30, y: 0, width: 20, height: 20 },
      });
      setup.graph.addNode(frame);
      return frame;
    });
    // Derived geometry settles every one of them somewhere new, as a large
    // imported file does on open; the pointer is far away from all of them.
    const geometry = setup.localScene.forOwner('geometry', {
      role: 'derived-background',
    });
    for (const frame of frames)
      geometry.replaceOverride(frame.id, { transform: { y: 400 } });
    geometry.replaceOverride(setup.layout.id, { transform: { x: 1_000 } });
    const settled = settledSceneGraph(setup.graph, setup.localScene);
    reconcileInsertionIndex(settled, setup.context.insertionIndex, new Set(['__all__']));
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    expectParity(setup);
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    // A container moved only by derived geometry is found where it settled.
    expect(findCanvasInsertionTarget(setup.context, projected, { x: 1_010, y: 30 }))
      .toBe(setup.layout.id);
    expect(findCanvasInsertionTarget(setup.context, projected, { x: 2_010, y: 410 }))
      .toBe(frames[0]!.id);
    let reads = 0;
    const counted = Object.assign(Object.create(projected) as typeof projected, {
      getNode: (id: string) => {
        reads++;
        return projected.getNode(id);
      },
    });
    expect(findCanvasInsertionTarget(setup.context, counted, { x: 100, y: 60 }))
      .toBe(setup.nested.id);
    expect(reads).toBeLessThan(20);
  });

  it('builds the shared ancestor path once for deeply nested targets', () => {
    const graph = createStandaloneSceneGraph();
    let parentId: string | null = null;
    for (let i = 0; i < 150; i++) {
      const frame = createTestNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200 },
      });
      graph.addNode(frame, parentId);
      parentId = frame.id;
    }
    const localScene = new LocalScene(graph);
    const insertionIndex = new SpatialIndex();
    reconcileInsertionIndex(graph, insertionIndex, new Set(['__all__']));
    const context = {
      insertionIndex,
      insertionIndexGraph: graph,
      insertionIndexVersion: graph.getVersion(),
      state: { getGraph: () => graph },
      localScene,
      worldTransformCache: new WorldTransformCache(),
      presence: { getLocalPresence: () => null },
    } as unknown as SharedEngineContext;
    const projected = effectiveSceneGraph(graph, localScene);
    const linearContext = {
      ...context,
      insertionIndex: undefined,
    } as unknown as SharedEngineContext;
    for (const [point, options] of [
      [{ x: 50, y: 50 }, {}],
      [{ x: 250, y: 250 }, {}],
      [{ x: 50, y: 50 }, { excluded: new Set([parentId!]) }],
      [{ x: 250, y: 250 }, { draggedBounds: { x: 30, y: 30, width: 20, height: 20 } }],
    ] as const) {
      expect(findCanvasInsertionTarget(context, projected, point, options)).toBe(
        findCanvasInsertionTarget(linearContext, projected, point, options),
      );
    }
    let nodeReads = 0;
    let ancestorReads = 0;
    const counted = Object.assign(Object.create(projected) as typeof projected, {
      getNode: (id: string) => {
        nodeReads++;
        return projected.getNode(id);
      },
      getAncestors: (id: string) => {
        const ancestors = projected.getAncestors(id);
        ancestorReads += ancestors.length;
        return ancestors;
      },
    });
    expect(findCanvasInsertionTarget(context, counted, { x: 50, y: 50 })).toBe(parentId);
    expect(nodeReads).toBeLessThan(1_000);
    expect(ancestorReads).toBeLessThan(600);
  });
});
