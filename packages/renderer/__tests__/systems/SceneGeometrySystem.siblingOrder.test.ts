import { expect, it, vi } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { SpatialIndex } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  reconcileSpatialIndex,
  settledSceneGraph,
} from '../../src/systems/SpatialIndexSystem';
import { ALL_SENTINEL, DirtyTracker } from '../../src/core/DirtyTracker';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { canvasStateFixture } from '../_canvasStateFixture';

const { solved } = vi.hoisted(() => ({ solved: new Set<string>() }));
vi.mock('@repo/engine/layout', async (importOriginal) => {
  const layout = await importOriginal<typeof import('@repo/engine/layout')>();
  return {
    ...layout,
    createRuntimeFlexState(
      ...args: Parameters<typeof layout.createRuntimeFlexState>
    ) {
      solved.add(args[0].id);
      return layout.createRuntimeFlexState(...args);
    },
  };
});

function fixture(wrap = false) {
  const graph = createStandaloneSceneGraph();
  const scene = new LocalScene(graph);
  const state = canvasStateFixture({ getGraph: () => graph });
  const tracker = new DirtyTracker(state);
  const system = new SceneGeometrySystem();
  const fixed = { horizontal: 'fixed', vertical: 'fixed' } as const;
  const flex = {
    ...DEFAULT_FLEX_LAYOUT,
    sizing: fixed,
    wrap,
    padding: { top: 0, bottom: 0, left: 0, right: 0 },
    distribution: { mode: 'packed', gap: 0 } as const,
  };
  const fill = {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    sizing: { horizontal: 'fill', vertical: 'fixed' } as const,
    bounds: { horizontal: { min: 20 }, vertical: {} },
  };
  const box = (width: number) => ({
    x: 0,
    y: 0,
    width,
    height: 25,
    rotation: 0,
  });
  graph.batchUpdate(() => {
    const root = createNode('frame', {
      transform: box(160),
      children: { clipContent: false, flexLayout: flex },
    });
    graph.addNode({ ...root, id: 'root' });
    for (const [id, width] of [
      ['a', 70],
      ['b', 30],
      ['c', 105],
    ] as const) {
      const container = createNode('frame', {
        transform: box(width),
        children: { clipContent: false, flexLayout: flex },
        layoutChild: wrap && id === 'b' ? fill : DEFAULT_FLEX_ITEM_LAYOUT,
      });
      graph.addNode({ ...container, id }, 'root');
      const leaf = createNode('rect', {
        transform: box(10),
        layoutChild: fill,
      });
      graph.addNode({ ...leaf, id: id + '-leaf' }, id);
    }
  });
  system.init({ state, localScene: scene } as never);
  function flush() {
    tracker.poll();
    return tracker.flush();
  }
  system.update(flush());
  return {
    graph,
    tracker,
    system,
    flush,
    settled: () => settledSceneGraph(graph, scene),
    boxOf: (id: string) => scene.getEffectiveNode(id)!.components.transform,
    close() {
      system.destroy();
      tracker.dispose();
      graph.destroy();
    },
  };
}

it('repositions siblings without resolving their unchanged child layouts', () => {
  const f = fixture();
  try {
    const before = f.boxOf('a-leaf');
    const index = new SpatialIndex();
    const hit = (x: number) => index.search({ x, y: 5, width: 0, height: 0 });
    reconcileSpatialIndex(f.settled(), index, new Set([ALL_SENTINEL]));
    expect(hit(5)).toContain('a-leaf');
    expect(hit(140)).not.toContain('a-leaf');
    f.graph.reorderChildren('root', ['c', 'b', 'a']);
    const dirty = f.flush();
    expect(dirty.siblingOrderOnlyNodes).toEqual(new Set(['a', 'b', 'c']));
    expect(dirty.nodeTouches.size).toBe(0);
    solved.clear();
    f.system.update(dirty);
    expect(solved).toEqual(new Set(['root']));
    expect(['c', 'b', 'a'].map((id) => f.boxOf(id).x)).toEqual([0, 105, 135]);
    expect(f.boxOf('a-leaf')).toEqual(before);
    reconcileSpatialIndex(
      f.settled(),
      index,
      dirty.nodes,
      undefined,
      undefined,
      dirty.nodeTouches,
    );
    expect(hit(5)).not.toContain('a-leaf');
    expect(hit(140)).toContain('a-leaf');
  } finally {
    f.close();
  }
});

it('relays a changed Fill allocation after siblings move to different wrapped lines', () => {
  const f = fixture(true);
  const oracle = fixture(true);
  try {
    const oldWidth = f.boxOf('b-leaf').width;
    for (const target of [f, oracle])
      target.graph.reorderChildren('root', ['a', 'c', 'b']);
    f.system.update(f.flush());
    oracle.tracker.markAll();
    oracle.system.update(oracle.flush());
    expect(oracle.boxOf('b-leaf').width).not.toBe(oldWidth);
    for (const id of ['root', 'a', 'b', 'c', 'a-leaf', 'b-leaf', 'c-leaf'])
      expect(f.boxOf(id)).toEqual(oracle.boxOf(id));
  } finally {
    f.close();
    oracle.close();
  }
});

it('revokes an already-polled reorder when a second source dirties the same node', () => {
  const f = fixture();
  try {
    f.graph.reorderChildren('root', ['c', 'b', 'a']);
    f.tracker.poll();
    f.graph.updateComponent('b', 'transform', { width: 74 });
    f.tracker.markFontText('c');
    const dirty = f.flush();
    expect(dirty.siblingOrderOnlyNodes).toEqual(new Set(['a']));
    solved.clear();
    f.system.update(dirty);
    expect(solved.has('b')).toBe(true);
    expect(f.boxOf('b-leaf').width).toBe(74);
  } finally {
    f.close();
  }
});

it('preserves a descendant edit made in the same transaction as a reorder', () => {
  const f = fixture();
  const oracle = fixture();
  try {
    for (const target of [f, oracle]) {
      target.graph.batchUpdate(() => {
        target.graph.reorderChildren('root', ['c', 'a', 'b']);
        target.graph.updateComponent('b-leaf', 'layoutChild', {
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        });
        target.graph.updateComponent('b-leaf', 'transform', { width: 41 });
      });
    }
    f.system.update(f.flush());
    oracle.tracker.markAll();
    oracle.system.update(oracle.flush());
    expect(f.boxOf('b-leaf').width).toBe(41);
    for (const id of ['root', 'a', 'b', 'c', 'a-leaf', 'b-leaf', 'c-leaf'])
      expect(f.boxOf(id)).toEqual(oracle.boxOf(id));
  } finally {
    f.close();
    oracle.close();
  }
});
