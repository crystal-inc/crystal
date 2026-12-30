import { describe, expect, it } from 'vitest';
import { uniformValue } from '@repo/shared';
import {
  SpatialIndex,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createTestComponentIndex,
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import { LocalScene, type SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { DirtyFlags } from '../../../src/types';
import { findCanvasInsertionTarget } from '../../../src/render-core/chrome/AutoLayoutInsertionPreview';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import {
  reconcileInsertionIndex,
  settledSceneGraph,
  SpatialIndexSystem,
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
    transform: { x: 310, y: 35, width: 130, height: 100, rotation: 90 },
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

function* insertionSweep(): Generator<Point> {
  for (let y = -30; y <= 190; y += 11) {
    for (let x = -30; x <= 900; x += 13) yield { x, y };
  }
}

function expectParity(
  setup: ReturnType<typeof fixture>,
  options: {
    excluded?: ReadonlySet<string>;
    pointTolerance?: number;
  } = {},
) {
  const projected = effectiveSceneGraph(setup.graph, setup.localScene);
  for (const point of insertionSweep()) {
    expect(
      findCanvasInsertionTarget(setup.context, projected, point, options),
      `indexed insertion differs from full traversal at ${point.x},${point.y}`,
    ).toBe(
      findCanvasInsertionTarget(setup.linearContext, projected, point, options),
    );
  }
}

describe('indexed canvas insertion', () => {
  it('preserves stacking, acceptance, and the drawn affine box', () => {
    const setup = fixture();
    expectParity(setup);
    expectParity(setup, { pointTolerance: 12 });
    expectParity(setup, {
      excluded: new Set([setup.front.id]),
    });
    const graph = effectiveSceneGraph(setup.graph, setup.localScene);
    const point = { x: 100, y: 60 };
    expect(findCanvasInsertionTarget(setup.context, graph, point)).toBe(
      setup.nested.id,
    );
    expect(
      findCanvasInsertionTarget(setup.context, graph, point, {
        accepts: (node) => node.id !== setup.nested.id,
      }),
    ).toBe(setup.front.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, point, {
        excluded: new Set([setup.front.id]),
      }),
    ).not.toBe(setup.nested.id);
    // The 90° parent maps the child's local centre (15,15) to (410,35).
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 410, y: 35 }),
    ).toBe(setup.rotatedChild.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 320, y: 50 }),
    ).toBeNull();
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 330, y: 140 }),
    ).toBe(setup.rotated.id);

    setup.graph.updateComponent(setup.front.id, 'appearance', { locked: true });
    expect(findCanvasInsertionTarget(setup.context, graph, point)).not.toBe(
      setup.nested.id,
    );

    // The parent's visual AABB includes this corner, its actual box does not.
    setup.graph.updateComponent(setup.rotated.id, 'transform', {
      rotation: 45,
    });
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 300, y: 10 }),
    ).toBeNull();
  });

  it('clips overflow, tests rounded ancestors, and rejects an empty rounded frame corner', () => {
    const setup = fixture();
    setup.graph.updateComponent(setup.front.id, 'children', {
      clipContent: true,
    });
    setup.graph.updateComponent(setup.nested.id, 'transform', {
      x: 160,
      y: 20,
    });
    const graph = effectiveSceneGraph(setup.graph, setup.localScene);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 245, y: 65 }),
    ).toBe(setup.nested.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 280, y: 65 }),
    ).toBeNull();
    setup.graph.updateComponent(setup.front.id, 'children', {
      clipContent: false,
    });
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 280, y: 65 }),
    ).toBe(setup.nested.id);

    // Restore the authored clipping policy before testing its rounded contour.
    setup.graph.updateComponent(setup.front.id, 'children', {
      clipContent: true,
    });
    setup.graph.updateComponent(setup.front.id, 'cornerRadius', {
      cornerRadius: uniformValue(50),
    });
    setup.graph.updateComponent(setup.nested.id, 'transform', { x: 0, y: 0 });
    // (1,1) is in the child's box but cut away by the parent's rounded corner.
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 76, y: 36 }),
    ).not.toBe(setup.front.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 110, y: 70 }),
    ).toBe(setup.nested.id);
    setup.graph.removeNode(setup.nested.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 76, y: 36 }),
    ).not.toBe(setup.front.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 150, y: 80 }),
    ).toBe(setup.front.id);
  });

  it('uses the full skewed box and mirrored child position', () => {
    const setup = fixture();
    setup.graph.updateComponent(setup.rotated.id, 'transform', {
      x: 700,
      y: 20,
      width: 100,
      height: 100,
      rotation: 0,
      skew: 60,
    });
    reconcileInsertionIndex(
      setup.graph,
      setup.context.insertionIndex,
      new Set(['__all__']),
    );
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    const graph = effectiveSceneGraph(setup.graph, setup.localScene);
    expectParity(setup);
    // For skew 60°, (0,0) maps to (700-25√3,45). These
    // points are inside/outside its parallelogram, the opposite of legacy x/y.
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 690, y: 60 }),
    ).toBe(setup.rotated.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 705, y: 110 }),
    ).toBeNull();
    setup.graph.updateComponent(setup.rotated.id, 'transform', {
      rotation: 0,
      skew: 0,
      flipHorizontal: true,
    });
    reconcileInsertionIndex(
      setup.graph,
      setup.context.insertionIndex,
      new Set(['__all__']),
    );
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    expectParity(setup);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 785, y: 35 }),
    ).toBe(setup.rotatedChild.id);
    expect(
      findCanvasInsertionTarget(setup.context, graph, { x: 715, y: 35 }),
    ).toBe(setup.rotated.id);
  });

  it('finds descendants moved by presence and then independently by LocalScene', () => {
    const setup = fixture();
    const getLocalPresence = setup.context.presence.getLocalPresence;
    setup.context.presence.getLocalPresence = () => ({
      gestureId: 'parent-preview',
      kind: 'local-transform',
      nodeIds: [setup.front.id],
      overrides: new Map([
        [
          setup.front.id,
          {
            transform: {
              ...setup.front.components.transform,
              x: 800,
              rotation: 90,
            },
          },
        ],
      ]),
    });
    const graph = effectiveSceneGraph(setup.graph, setup.localScene);
    // Parent centre (890,110); child centre offset (-32.5,-22.5)
    // rotates to (+22.5,-32.5), putting the child at (912.5,77.5).
    const point = { x: 912.5, y: 77.5 };
    expect(findCanvasInsertionTarget(setup.context, graph, point)).toBe(
      setup.nested.id,
    );
    expect(findCanvasInsertionTarget(setup.linearContext, graph, point)).toBe(
      setup.nested.id,
    );
    setup.context.presence.getLocalPresence = getLocalPresence;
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
      excluded: new Set([setup.rotated.id]),
    });
    owner.clear();
  });

  it('reindexes a parent-only change and finds a later commit before index update', () => {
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

    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    const point = { x: 750, y: 40 };
    expect(
      findCanvasInsertionTarget(setup.context, projected, point),
    ).toBeNull();
    const added = createTestNode('frame', {
      transform: { x: 720, y: 10, width: 80, height: 80 },
    });
    setup.graph.addNode(added);
    expect(setup.context.insertionIndexVersion).not.toBe(
      setup.graph.getVersion(),
    );
    expect(findCanvasInsertionTarget(setup.context, projected, point)).toBe(
      added.id,
    );
  });

  it('does not walk unrelated roots on each pointer movement', () => {
    const setup = fixture();
    for (let i = 0; i < 1_000; i++) {
      setup.graph.addNode(
        createTestNode('rect', {
          transform: { x: 2_000 + i * 12, y: 0, width: 10, height: 10 },
        }),
      );
    }
    reconcileInsertionIndex(
      setup.graph,
      setup.context.insertionIndex,
      new Set(['__all__']),
    );
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    let reads = 0;
    const counted = Object.assign(
      Object.create(projected) as typeof projected,
      {
        getNode: (id: string) => {
          reads++;
          return projected.getNode(id);
        },
      },
    );
    expect(
      findCanvasInsertionTarget(setup.context, counted, { x: 100, y: 60 }),
    ).toBe(setup.nested.id);
    expect(reads).toBeLessThan(20);
  });

  it('searches derived background geometry through the index, not per move', () => {
    const setup = fixture();
    const geometry = setup.localScene.forOwner('geometry', {
      role: 'derived-background',
    });
    geometry.replaceOverride(setup.layout.id, { transform: { x: 1_000 } });
    // The added roots start at x=2,000, beyond every point in this sweep.
    // Compute the nearby answers before the distant roots join the index.
    const nearby = effectiveSceneGraph(setup.graph, setup.localScene);
    const linear = {
      ...setup.linearContext,
      worldTransformCache: new WorldTransformCache(),
    };
    const expected = Array.from(insertionSweep(), (point) => ({
      point,
      target: findCanvasInsertionTarget(linear, nearby, point),
    }));
    const frames = Array.from({ length: 100 }, (_, i) => {
      const frame = createTestNode('frame', {
        transform: { x: 2_000 + i * 30, y: 0, width: 20, height: 20 },
      });
      setup.graph.addNode(frame);
      return frame;
    });
    // Derived geometry settles every one of them somewhere new, as a large
    // imported file does on open; the pointer is far away from all of them.
    for (const frame of frames)
      geometry.replaceOverride(frame.id, { transform: { y: 400 } });
    const settled = settledSceneGraph(setup.graph, setup.localScene);
    reconcileInsertionIndex(
      settled,
      setup.context.insertionIndex,
      new Set(['__all__']),
    );
    setup.context.insertionIndexVersion = setup.graph.getVersion();
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    for (const { point, target } of expected) {
      expect(
        findCanvasInsertionTarget(setup.context, projected, point),
        `distant derived roots changed insertion at ${point.x},${point.y}`,
      ).toBe(target);
    }
    // Keep full-scene traversal coverage at the unchanged nearby target,
    // the moved layout, and the moved distant root's old and new boxes.
    expect(
      findCanvasInsertionTarget(linear, projected, { x: 100, y: 60 }),
    ).toBe(setup.nested.id);
    expect(
      findCanvasInsertionTarget(linear, projected, { x: 1_010, y: 30 }),
    ).toBe(setup.layout.id);
    expect(
      findCanvasInsertionTarget(linear, projected, { x: 2_010, y: 410 }),
    ).toBe(frames[0]!.id);
    expect(
      findCanvasInsertionTarget(linear, projected, { x: 2_010, y: 10 }),
    ).toBeNull();
    expect(
      findCanvasInsertionTarget(setup.context, projected, { x: 2_010, y: 10 }),
    ).toBeNull();
    // A container moved only by derived geometry is found where it settled.
    expect(
      findCanvasInsertionTarget(setup.context, projected, { x: 1_010, y: 30 }),
    ).toBe(setup.layout.id);
    expect(
      findCanvasInsertionTarget(setup.context, projected, { x: 2_010, y: 410 }),
    ).toBe(frames[0]!.id);
    let reads = 0;
    const counted = Object.assign(
      Object.create(projected) as typeof projected,
      {
        getNode: (id: string) => {
          reads++;
          return projected.getNode(id);
        },
      },
    );
    expect(
      findCanvasInsertionTarget(setup.context, counted, { x: 100, y: 60 }),
    ).toBe(setup.nested.id);
    expect(reads).toBeLessThan(20);
  });

  it('prunes an excluded duplicate tree before reading any of its children', () => {
    const setup = fixture();
    const overlay = setup.localScene.forOwner('duplicate');
    const root = createTestNode('frame');
    overlay.addGhost(root, null);
    const children = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const node = createTestNode('frame');
      children.add(node.id);
      overlay.addGhost(node, root.id);
    }
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    let childReads = 0;
    const counted = Object.assign(
      Object.create(projected) as typeof projected,
      {
        getNode(id: string) {
          if (children.has(id)) childReads++;
          return projected.getNode(id);
        },
      },
    );
    const pointer = { x: 100, y: 60 };
    const options = { excluded: new Set([root.id]) };
    expect(
      findCanvasInsertionTarget(setup.context, counted, pointer, options),
    ).toBe(
      findCanvasInsertionTarget(
        setup.linearContext,
        projected,
        pointer,
        options,
      ),
    );
    expect(childReads).toBe(0);
  });

  it('finds live targets when ghost parents arrive later, move or are shadowed by another owner', () => {
    const setup = fixture();
    const owner = setup.localScene.forOwner('duplicate');
    const other = setup.localScene.forOwner('remote-preview');
    const root = createTestNode('frame', {
      transform: { x: 600, y: 280, width: 150, height: 120 },
    });
    const nested = createTestNode('frame', {
      transform: { x: 20, y: 20, width: 60, height: 45 },
    });
    const leaf = createTestNode('frame', {
      transform: { x: 2, y: 2, width: 18, height: 15 },
    });
    const projected = effectiveSceneGraph(setup.graph, setup.localScene);
    const check = (x: number, y: number, expected: string | null) => {
      const point = { x, y };
      expect(findCanvasInsertionTarget(setup.context, projected, point)).toBe(
        expected,
      );
      expect(
        findCanvasInsertionTarget(setup.linearContext, projected, point),
      ).toBe(expected);
    };
    owner.addGhost(nested, root.id);
    other.addGhost(leaf, nested.id);
    owner.addGhost(root, null);
    check(626, 306, leaf.id);
    owner.reparent(nested.id, null, 'z');
    other.addGhost(
      {
        ...nested,
        components: {
          ...nested.components,
          transform: { ...nested.components.transform, x: 600, y: 470 },
        },
      },
      null,
    );
    check(606, 476, leaf.id);
    other.clear();
    check(26, 26, nested.id);
    owner.remove(root.id);
    check(26, 26, nested.id);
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
    ] as const) {
      expect(
        findCanvasInsertionTarget(context, projected, point, options),
      ).toBe(
        findCanvasInsertionTarget(linearContext, projected, point, options),
      );
    }
    let nodeReads = 0;
    let ancestorReads = 0;
    const counted = Object.assign(
      Object.create(projected) as typeof projected,
      {
        getNode: (id: string) => {
          nodeReads++;
          return projected.getNode(id);
        },
        getAncestors: (id: string) => {
          const ancestors = projected.getAncestors(id);
          ancestorReads += ancestors.length;
          return ancestors;
        },
      },
    );
    expect(findCanvasInsertionTarget(context, counted, { x: 50, y: 50 })).toBe(
      parentId,
    );
    expect(nodeReads).toBeLessThan(1_000);
    expect(ancestorReads).toBe(0);
  });
});

describe('canvas insertion between index updates', () => {
  function indexed(unrelated: number) {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200 },
    });
    graph.batchUpdate(() => {
      graph.addNode(frame);
      for (let i = 0; i < unrelated; i++)
        graph.addNode(
          createTestNode('frame', {
            transform: { x: 1_000 + i * 12, y: 0, width: 10, height: 10 },
          }),
        );
    });
    const localScene = new LocalScene(graph);
    const components = createTestComponentIndex(graph, 'page');
    const context = {
      state: {
        getGraph: () => graph,
        getActivePageId: () => 'page',
        getComponentIndex: () => components,
      },
      localScene,
      spatialIndex: new SpatialIndex(),
      insertionIndex: new SpatialIndex(),
      insertionIndexGraph: null,
      insertionIndexVersion: -1,
      worldTransformCache: new WorldTransformCache(),
      presence: { getLocalPresence: () => null },
      dirtyTracker: { markNode: () => {} },
      requestRender: () => {},
    } as unknown as SharedEngineContext;
    const system = new SpatialIndexSystem();
    system.init(context);
    return { graph, frame, localScene, context, system };
  }

  function countedReads(graph: SceneGraphLike) {
    const counter = { reads: 0 };
    const counted = Object.assign(Object.create(graph) as SceneGraphLike, {
      getNode: (id: string) => {
        counter.reads++;
        return graph.getNode(id);
      },
    });
    return { counted, counter };
  }

  it.each([100, 2_000])(
    'searches the index and only the edited subtrees while %i unrelated roots wait for the next frame',
    (unrelated) => {
      const s = indexed(unrelated);
      // A peer adds roots, moves the frame and puts a new container inside
      // it, all before SpatialIndexSystem runs again.
      for (let i = 0; i < 20; i++)
        s.graph.addNode(
          createTestNode('rect', {
            transform: { x: 5_000 + i, y: 5_000, width: 5, height: 5 },
          }),
        );
      s.graph.updateComponent(s.frame.id, 'transform', { x: 400 });
      const inner = createTestNode('frame', {
        transform: { x: 10, y: 10, width: 50, height: 50 },
      });
      s.graph.addNode(inner, s.frame.id);
      expect(s.context.insertionIndexVersion).not.toBe(s.graph.getVersion());

      const projected = effectiveSceneGraph(s.graph, s.localScene);
      const { counted, counter } = countedReads(projected);
      expect(
        findCanvasInsertionTarget(s.context, counted, { x: 430, y: 30 }),
      ).toBe(inner.id);
      expect(
        findCanvasInsertionTarget(s.context, counted, { x: 550, y: 150 }),
      ).toBe(s.frame.id);
      expect(
        findCanvasInsertionTarget(s.context, counted, { x: 50, y: 50 }),
      ).toBeNull();
      // Proportional to the edits, never to the page.
      expect(counter.reads).toBeLessThan(150);
      s.system.destroy();
    },
  );

  it('stops answering from changes once the index is current again', () => {
    const s = indexed(10);
    s.graph.updateComponent(s.frame.id, 'transform', { x: 400 });
    expect(s.context.insertionIndexChanges?.()).toEqual(new Set([s.frame.id]));
    s.system.update({
      isEmpty: false,
      nodes: new Set([s.frame.id]),
      nodeTouches: new Map(),
    } as unknown as DirtyFlags);
    expect(s.context.insertionIndexVersion).toBe(s.graph.getVersion());
    expect(s.context.insertionIndexChanges?.()).toEqual(new Set());
    s.system.destroy();
    expect(s.context.insertionIndexChanges).toBeUndefined();
  });
});
