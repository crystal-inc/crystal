/**
 * `presenceSceneGraph`: the scene as it is being DRAWN, on the graph surface
 * every geometry helper already takes.
 *
 * The point of the projection is that a consumer does not have to know it is
 * there. So these tests ask ORDINARY graph questions (`getNode`,
 * `nodeWorldAffine`, `getDescendants`) and check the answers describe the live
 * gesture, and, most of all, that they agree term for term with
 * `resolveEffectiveWorldAffine`, which is what the hover outline is placed by.
 */
import { describe, it, expect } from 'vitest';
import {
  WorldTransformCache,
  nodeWorldAffine,
  decomposeAffine,
} from '@repo/engine/geometry';
import type { GesturePresence } from '../../../src/core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  resolveEffectiveWorldAffine,
} from '../../../src/core/effectiveTransform';
import {
  drawnScene,
  presenceSceneGraph,
} from '../../../src/rendering/helpers/presenceSceneGraph';
import { LocalScene } from '@repo/engine/scene';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { dragPresence } from '../../_gesturePresence';
import { frameWithChild } from './_drawnSceneFixture';

describe('presenceSceneGraph', () => {
  it('returns the original graph and no search without overrides', () => {
    const graph = frameWithChild();
    const cache = new WorldTransformCache();
    expect(presenceSceneGraph(graph, cache, null)).toBe(graph);
    const empty: GesturePresence = {
      gestureId: 'g',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    };
    expect(presenceSceneGraph(graph, cache, empty)).toBe(graph);

    const scene = drawnScene(graph, cache, null);
    expect(scene.graph).toBe(graph);
    expect(scene.unindexed).toBeUndefined();
  });

  it('projects the dragged parent, child and hit targets without changing topology', () => {
    const graph = frameWithChild();
    const { graph: live, unindexed } = drawnScene(
      graph,
      new WorldTransformCache(),
      dragPresence(graph, 'f', 300, 40),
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

    // Its own box is unchanged. It moves because its PARENT does.
    expect(live.getNode('c')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
    });
    const world = nodeWorldAffine(live, 'c');
    expect(world.tx).toBeCloseTo(350, 9);
    expect(world.ty).toBeCloseTo(90, 9);

    expect(live.getRootIds()).toEqual(graph.getRootIds());
    expect(live.getChildIds('f')).toEqual(['c']);
    expect(live.getDescendants('f').map((n) => n.id)).toEqual(['c']);
    expect(live.getParent('c')!.id).toBe('f');
    expect(live.getAncestors('c').map((n) => n.id)).toEqual(['f']);
    expect([...live.getAllNodes().keys()].sort()).toEqual(['c', 'f']);

    // The graph and search describe the same frame at 300..500 × 40..240.
    expect(nodeWorldAffine(live, 'f').tx).toBeCloseTo(300, 9);
    expect(unindexed!({ x: 320, y: 60, width: 1, height: 1 })).toEqual(['f']);
    expect(unindexed!({ x: 20, y: 60, width: 1, height: 1 })).toEqual([]);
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
    const presence = dragPresence(graph, 'f', 313.5, -47.25);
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

  it('decodes mirrored ancestor and child rotations once while retaining preview ghosts', () => {
    const graph = frameWithChild();
    graph.updateComponent('f', 'transform', { rotation: 20 });
    graph.updateComponent('c', 'transform', { rotation: 10 });
    const local = new LocalScene(graph);
    const preview = local.forOwner('rotation');
    preview.overrideNode('f', { transform: { rotation: 40 } });
    preview.overrideNode('c', { transform: { rotation: 40 } });
    preview.addGhost({ ...graph.getNode('c')!, id: 'ghost' }, 'f');
    const presence: GesturePresence = {
      gestureId: 'rotate-parent-and-child',
      kind: 'rotate',
      nodeIds: ['f', 'c'],
      overrides: new Map([
        [
          'f',
          {
            transform: {
              ...graph.getNode('f')!.components.transform,
              rotation: 40,
            },
          },
        ],
        [
          'c',
          {
            transform: {
              ...graph.getNode('c')!.components.transform,
              rotation: 60,
            },
          },
        ],
      ]),
    };
    const live = presenceSceneGraph(
      effectiveSceneGraph(graph, local),
      new WorldTransformCache(),
      presence,
      graph,
    );

    // Child world delta is 60° - committed 30°; its new local 40° is
    // composed with the parent's live 40°, rather than decoded a second time.
    expect(live.getNode('c')!.components.transform.rotation).toBeCloseTo(40);
    expect(decomposeAffine(nodeWorldAffine(live, 'c')).rotation).toBeCloseTo(
      80,
    );
    expect(live.getNode('ghost')).toBeDefined();
    expect(live.getChildIds('f')).toContain('ghost');
    expect(live.getAllNodes().has('ghost')).toBe(true);
    expect(graph.getNode('ghost')).toBeUndefined();
  });

  // Regression: an Auto Layout parent placed by private derived geometry put
  // the selection frame of a resized child off by the parent's offset.
  it('decodes a resize against the committed parent offset the gesture encoded', () => {
    const graph = frameWithChild();
    const local = new LocalScene(graph);
    local
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode('f', { transform: { x: 72, y: 18 } });
    // Resize transport: target local x/y plus the committed parent offset (0, 0).
    const presence: GesturePresence = {
      gestureId: 'resize-child',
      kind: 'resize',
      nodeIds: ['c'],
      overrides: new Map([
        [
          'c',
          {
            transform: {
              ...graph.getNode('c')!.components.transform,
              width: 140,
            },
          },
        ],
      ]),
    };
    const wtc = new WorldTransformCache();
    const live = presenceSceneGraph(
      effectiveSceneGraph(graph, local),
      wtc,
      presence,
      graph,
    );

    // The selection frame decodes the same Presence again over the drawn graph.
    const outline = resolveEffectiveWorldAffine(
      live,
      wtc,
      'c',
      createEffectiveTransformFrame(presence),
    );
    expect(outline.tx).toBeCloseTo(122, 9);
    expect(outline.ty).toBeCloseTo(68, 9);
    expect(live.getNode('c')!.components.transform).toMatchObject({
      x: 50,
      y: 50,
      width: 140,
    });
    const world = nodeWorldAffine(live, 'c');
    expect(world.tx).toBeCloseTo(122, 9);
    expect(world.ty).toBeCloseTo(68, 9);
  });
});

describe('drawnScene', () => {
  /**
   * Derived geometry is indexed at its settled bounds, so it must not turn
   * every pointer move into a linear scan: a large imported file holds such a
   * patch on thousands of nodes, and hover cost ~65 ms a move.
   */
  it('searches only previews, never the derived background geometry', () => {
    const graph = frameWithChild();
    const local = new LocalScene(graph);
    local
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode('f', { transform: { width: 300 } });
    const settled = drawnScene(graph, new WorldTransformCache(), null, local);
    expect(settled.unindexed).toBeUndefined();

    local.forOwner('remote').overrideNode('c', { transform: { x: 400 } });
    const previewed = drawnScene(graph, new WorldTransformCache(), null, local);
    expect(
      previewed.unindexed!({ x: 460, y: 60, width: 1, height: 1 }),
    ).toEqual(['c']);
  });
});
