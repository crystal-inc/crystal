import { afterEach, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { ComponentIndexChange } from '@repo/engine/scene';
import { MarqueeSceneQuery } from '../../../src/interactions/helpers/MarqueeSceneQuery';
import { emptyComponentIndex } from '../../_sceneSelection';
import { makeHarness } from '../_selectionHarness';

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('rect', {
      transform: { x: 10, y: 0, width: 20, height: 20 },
    }),
    id: 'node',
  });
  const harness = makeHarness(graph);
  const query = new MarqueeSceneQuery(harness.ctx);
  const preview = harness.ctx.localScene.forOwner(Symbol('preview'));
  const bounds = (x: number) => ({ x, y: 0, width: 40, height: 40 });
  return { graph, harness, query, preview, bounds };
}

it('refreshes supplemental candidates and precise bounds after overlay invalidation', () => {
  const { graph, query, preview, bounds } = fixture();
  try {
    preview.overrideNode('node', { transform: { x: 100 } });
    query.begin();
    expect(query.query(bounds(90)).candidateIds).toContain('node');
    expect(query.query(bounds(90)).nodeBounds('node').x).toBe(100);
    preview.overrideNode('node', { transform: { x: 200 } });
    expect(query.query(bounds(90)).candidateIds).not.toContain('node');
    expect(query.query(bounds(190)).candidateIds).toContain('node');
    expect(query.query(bounds(190)).nodeBounds('node').x).toBe(200);
  } finally {
    query.destroy();
    graph.destroy();
  }
});

it.each(['clear', 'destroy'] as const)(
  '%s releases other subscriptions and capture when a source unsubscribe throws',
  (action) => {
    const { graph, harness, query, preview, bounds } = fixture();
    const failure = new Error('source unsubscribe failed');
    const subscribe = harness.ctx.localScene.subscribe.bind(
      harness.ctx.localScene,
    );
    vi.spyOn(harness.ctx.localScene, 'subscribe').mockImplementation(
      (listener) => {
        const unsubscribe = subscribe(listener);
        return () => {
          unsubscribe();
          throw failure;
        };
      },
    );
    const componentListeners = new Set<
      (change: ComponentIndexChange) => void
    >();
    const components = {
      ...emptyComponentIndex,
      subscribeComponentIndex(
        listener: (change: ComponentIndexChange) => void,
      ) {
        componentListeners.add(listener);
        return () => {
          componentListeners.delete(listener);
        };
      },
    };
    vi.spyOn(harness.ctx.state, 'getComponentIndex').mockReturnValue(
      components,
    );
    try {
      preview.overrideNode('node', { transform: { x: 100 } });
      query.begin();
      expect(query.query(bounds(90)).nodeBounds('node').x).toBe(100);
      expect(() => query[action]()).toThrow();
      // These listeners belong to the external source, not the query's internals.
      expect(componentListeners.size).toBe(0);
      if (action === 'clear') {
        preview.overrideNode('node', { transform: { x: 200 } });
        // No source listener remains to invalidate a leaked prior capture.
        expect(query.query(bounds(190)).nodeBounds('node').x).toBe(200);
      } else {
        expect(() => query.query(bounds(190))).toThrow('destroyed');
      }
      expect(() => query.destroy()).not.toThrow();
    } finally {
      vi.restoreAllMocks();
      try {
        query.destroy();
      } catch {
        /* baseline cleanup failure is under test */
      }
      graph.destroy();
    }
  },
);

it('retains the committed index through capture replacement and gesture teardown', () => {
  const { graph, harness, query, bounds } = fixture();
  try {
    query.begin();
    expect(query.query(bounds(0)).graph).toBe(graph);
    expect(query.query(bounds(0)).candidateIds).toEqual(['node']);
    query.clear();
    query.begin();
    expect(query.query(bounds(0)).candidateIds).toEqual(['node']);
    query.destroy();
    expect(harness.ctx.spatialIndex.search(bounds(0))).toEqual(['node']);
  } finally {
    query.destroy();
    graph.destroy();
  }
});
