/**
 * `liveGestureCandidates` — the stand-in index for the nodes the real one is
 * WRONG about while a gesture holds them somewhere else.
 *
 * It is asked in the terms the spatial index is asked in: a rect goes in, the
 * ids near it come out. What is measured here is that "near" means near where
 * they are DRAWN, and that the subtree a container carries is included.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  WorldTransformCache,
  SpatialIndex,
  getNodeRotatedVisualBounds,
} from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { liveGestureCandidates } from '../../../src/rendering/helpers/liveGestureCandidates';
import { presenceSceneGraph } from '../../../src/rendering/helpers/presenceSceneGraph';
import { dragPresence } from '../../_gesturePresence';
import { frameWithChild } from './_drawnSceneFixture';

describe('liveGestureCandidates', () => {
  it('finds only drawn drag bounds through the general and inverse-index paths', () => {
    const graph = frameWithChild();
    expect(liveGestureCandidates(graph, null)).toBeUndefined();

    const drag = dragPresence(graph, 'f', 300, 40);
    const live = presenceSceneGraph(graph, new WorldTransformCache(), drag);
    const carriedChild = { x: 400, y: 140, width: 1, height: 1 };
    const frameOnly = { x: 320, y: 60, width: 1, height: 1 };
    const committed = { x: 100, y: 100, width: 1, height: 1 };
    const scan = liveGestureCandidates(live, drag)!;
    expect(new Set(scan(carriedChild))).toEqual(new Set(['f', 'c']));
    expect(scan(frameOnly)).toEqual(['f']);
    expect(scan(committed)).toEqual([]);

    const index = new SpatialIndex();
    for (const id of graph.getAllNodes().keys()) {
      index.insert(id, getNodeRotatedVisualBounds(graph, id));
    }
    const indexedSearch = vi.spyOn(index, 'search');
    const presence = {
      ...drag,
      rigidTranslation: {
        sourceGraph: graph,
        sourceVersion: graph.getVersion(),
        dx: 300,
        dy: 40,
        errorX: 0,
        errorY: 0,
        nodeIds: new Set(['f', 'c']),
      },
    };
    const inverse = liveGestureCandidates(live, presence, undefined, {
      graph,
      index,
    })!;
    expect(new Set(inverse(carriedChild))).toEqual(new Set(['f', 'c']));
    expect(inverse(committed)).toEqual([]);
    expect(indexedSearch).toHaveBeenCalledTimes(2);
  });

  it('matches the general scan for a rotated frame carrying many children', () => {
    const graph = frameWithChild();
    graph.updateComponent('f', 'transform', { rotation: 25 });
    for (let i = 0; i < 80; i++) {
      graph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: (i % 10) * 23,
              y: Math.floor(i / 10) * 23,
              width: 18,
              height: 18,
              rotation: i % 7,
            },
          }),
          id: `child-${i}`,
        },
        'f',
      );
    }
    const index = new SpatialIndex();
    const ids = new Set(graph.getAllNodes().keys());
    for (const id of ids)
      index.insert(id, getNodeRotatedVisualBounds(graph, id));
    const presence = {
      ...dragPresence(graph, 'f', 300, 40),
      rigidTranslation: {
        sourceGraph: graph,
        sourceVersion: graph.getVersion(),
        dx: 300,
        dy: 40,
        errorX: 1e-6,
        errorY: 1e-6,
        nodeIds: ids,
      },
    };
    const live = presenceSceneGraph(graph, new WorldTransformCache(), presence);
    const indexedSearch = vi.spyOn(index, 'search');
    const fast = liveGestureCandidates(live, presence, undefined, {
      graph,
      index,
    })!;
    const scan = liveGestureCandidates(live, {
      ...presence,
      rigidTranslation: undefined,
    })!;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 12; x++) {
        const rect = { x: 270 + x * 30, y: 20 + y * 30, width: 4, height: 4 };
        expect(new Set(fast(rect))).toEqual(new Set(scan(rect)));
      }
    }
    expect(indexedSearch).toHaveBeenCalledTimes(96);
  });

  it('uses a conservative error window for rounded targets and falls back on version change', () => {
    const graph = frameWithChild();
    const index = new SpatialIndex();
    for (const id of graph.getAllNodes().keys()) {
      index.insert(id, getNodeRotatedVisualBounds(graph, id));
    }
    const presence = {
      ...dragPresence(graph, 'f', 300.4, 40),
      rigidTranslation: {
        sourceGraph: graph,
        sourceVersion: graph.getVersion(),
        dx: 300,
        dy: 40,
        errorX: 0.4,
        errorY: 0,
        nodeIds: new Set(['f', 'c']),
      },
    };
    const live = presenceSceneGraph(graph, new WorldTransformCache(), presence);
    const rect = { x: 450.2, y: 140, width: 0.1, height: 0.1 };
    expect(
      liveGestureCandidates(live, presence, undefined, { graph, index })!(rect),
    ).toContain('c');
    // A changed source graph invalidates the inverse mapping; the general
    // drawn-bounds path still finds the same live child.
    const stale = {
      ...presence,
      rigidTranslation: { ...presence.rigidTranslation, sourceVersion: -1 },
    };
    expect(
      liveGestureCandidates(live, stale, undefined, { graph, index })!(rect),
    ).toContain('c');
  });

  it('does not trust an index from another graph with the same version', () => {
    const graph = frameWithChild();
    const other = frameWithChild();
    expect(other.getVersion()).toBe(graph.getVersion());
    const index = new SpatialIndex();
    const searchIndex = vi.spyOn(index, 'search');
    const presence = {
      ...dragPresence(graph, 'f', 300, 40),
      rigidTranslation: {
        sourceGraph: graph,
        sourceVersion: graph.getVersion(),
        dx: 300,
        dy: 40,
        errorX: 0,
        errorY: 0,
        nodeIds: new Set(['f', 'c']),
      },
    };
    const live = presenceSceneGraph(graph, new WorldTransformCache(), presence);
    const search = liveGestureCandidates(live, presence, undefined, {
      graph: other,
      index,
    })!;
    expect(search({ x: 400, y: 140, width: 1, height: 1 })).toContain('c');
    expect(searchIndex).not.toHaveBeenCalled();
  });

  it('skips an id the graph no longer knows about', () => {
    const graph = frameWithChild();
    const gone = dragPresence(graph, 'f', 1, 1);
    expect(
      liveGestureCandidates(graph, {
        ...gone,
        nodeIds: ['vanished'],
        overrides: new Map([['vanished', [...gone.overrides.values()][0]!]]),
      }),
    ).toBeUndefined();
  });
});
