/**
 * `presenceSceneGraph` — the scene as it is being DRAWN, on the graph surface
 * every geometry helper already takes.
 *
 * The point of the projection is that a consumer does not have to know it is
 * there. So these tests ask ORDINARY graph questions (`getNode`,
 * `nodeWorldAffine`, `getDescendants`) and check the answers describe the live
 * gesture — and, most of all, that they agree term for term with
 * `resolveEffectiveWorldAffine`, which is what the hover outline is placed by.
 */
import { describe, it, expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { WorldTransformCache, nodeWorldAffine } from '@repo/engine/geometry';
import type { GesturePresence } from '../../../src/core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  resolveEffectiveWorldAffine,
} from '../../../src/core/effectiveTransform';
import {
  liveGestureCandidates,
  presenceSceneGraph,
} from '../../../src/rendering/helpers/presenceSceneGraph';

/** A frame at (0,0) 200×200 holding a rect at local (50,50) 100×100. */
function frameWithChild() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    }),
    id: 'f',
  });
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      }),
      id: 'c',
    },
    'f',
  );
  return graph;
}

function dragPresence(
  transform: Record<string, unknown>,
  id = 'f',
): GesturePresence {
  return {
    gestureId: 'g',
    kind: 'drag',
    nodeIds: [id],
    overrides: new Map([[id, { transform: transform as never }]]),
  };
}

describe('presenceSceneGraph', () => {
  it('is the input graph itself when nothing is in flight', () => {
    const graph = frameWithChild();
    expect(presenceSceneGraph(graph, new WorldTransformCache(), null)).toBe(
      graph,
    );
  });

  it('is the input graph itself when a gesture holds no overrides', () => {
    const graph = frameWithChild();
    const empty: GesturePresence = {
      gestureId: 'g',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    };
    expect(presenceSceneGraph(graph, new WorldTransformCache(), empty)).toBe(
      graph,
    );
  });

  it('reports the overridden node in its live PARENT-LOCAL box', () => {
    const graph = frameWithChild();
    const live = presenceSceneGraph(
      graph,
      new WorldTransformCache(),
      // Drag transport: x/y are true WORLD positions.
      dragPresence({
        ...graph.getNode('f')!.components.transform,
        x: 300,
        y: 40,
      }),
    );

    // A root's parent-local box IS its world box.
    expect(live.getNode('f')!.components.transform).toMatchObject({
      x: 300,
      y: 40,
      width: 200,
      height: 200,
    });
    // The committed graph is untouched.
    expect(graph.getNode('f')!.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
  });

  it('carries a child of a dragged container without an override of its own', () => {
    const graph = frameWithChild();
    const live = presenceSceneGraph(
      graph,
      new WorldTransformCache(),
      dragPresence({
        ...graph.getNode('f')!.components.transform,
        x: 300,
        y: 40,
      }),
    );

    // Its own box is unchanged — it moves because its PARENT does.
    expect(live.getNode('c')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
    const world = nodeWorldAffine(live, 'c');
    expect(world.tx).toBeCloseTo(350, 9);
    expect(world.ty).toBeCloseTo(90, 9);
  });

  /**
   * The load-bearing equality. The hover outline is placed by
   * `resolveEffectiveWorldAffine`; the hit test places every node with
   * `nodeWorldAffine` over whatever graph it was handed. Those two have to be
   * the same matrix, or the pointer and the outline are back to two pictures.
   */
  it('places a node exactly where the hover outline places it', () => {
    const graph = frameWithChild();
    const wtc = new WorldTransformCache();
    const presence = dragPresence({
      ...graph.getNode('f')!.components.transform,
      x: 313.5,
      y: -47.25,
    });
    const live = presenceSceneGraph(graph, wtc, presence);

    for (const id of ['f', 'c']) {
      const outlinePlacement = resolveEffectiveWorldAffine(
        graph,
        wtc,
        id,
        createEffectiveTransformFrame(presence),
      );
      expect(nodeWorldAffine(live, id)).toEqual(outlinePlacement);
    }
  });

  it('leaves topology alone — a gesture moves things, it does not reparent them', () => {
    const graph = frameWithChild();
    const live = presenceSceneGraph(
      graph,
      new WorldTransformCache(),
      dragPresence({
        ...graph.getNode('f')!.components.transform,
        x: 300,
        y: 40,
      }),
    );

    expect(live.getRootIds()).toEqual(graph.getRootIds());
    expect(live.getChildIds('f')).toEqual(['c']);
    expect(live.getDescendants('f').map((n) => n.id)).toEqual(['c']);
    expect(live.getParent('c')!.id).toBe('f');
    expect(live.getAncestors('c').map((n) => n.id)).toEqual(['f']);
  });
});

describe('liveGestureCandidates', () => {
  /** A drag that carries the frame — and its child — to 300, 40. */
  function draggedFrame() {
    const graph = frameWithChild();
    const presence = dragPresence({
      ...graph.getNode('f')!.components.transform,
      x: 300,
      y: 40,
    });
    const live = presenceSceneGraph(graph, new WorldTransformCache(), presence);
    return { live, presence };
  }

  it('is absent with nothing in flight, so an idle canvas takes no branch', () => {
    expect(
      liveGestureCandidates(frameWithChild(), null),
    ).toBeUndefined();
  });

  it('names the overridden node AND the subtree it carries, where they are drawn', () => {
    const { live, presence } = draggedFrame();
    const search = liveGestureCandidates(live, presence)!;

    // The child is drawn over 350..450 × 90..190; the frame over 300..500 × 40..240.
    expect(new Set(search({ x: 400, y: 140, width: 1, height: 1 }))).toEqual(
      new Set(['f', 'c']),
    );
    // Inside the frame but clear of the child.
    expect(search({ x: 320, y: 60, width: 1, height: 1 })).toEqual(['f']);
  });

  it('says nothing about the place they were committed', () => {
    const { live, presence } = draggedFrame();
    const search = liveGestureCandidates(live, presence)!;

    expect(search({ x: 100, y: 100, width: 1, height: 1 })).toEqual([]);
  });

  it('skips an id the graph no longer knows about', () => {
    const graph = frameWithChild();
    expect(
      liveGestureCandidates(graph, dragPresence({ x: 1, y: 1 }, 'gone')),
    ).toBeUndefined();
  });
});
