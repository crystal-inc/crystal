import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { hitTest } from '../../src/scene/traversal';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator, uniformValue } from '@repo/shared';
import { getNodeVisualBounds } from '../../src/geometry/bounds';
import type { Bounds } from '../../src/geometry/types';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('hitTest', () => {
  it('returns the deepest node at a point', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0,
      y: 0,
      width: 500,
      height: 500, rotation: 0 } });
    g.addNode(frame);
    const rect = createNode('rect', { transform: { x: 10,
      y: 10,
      width: 50,
      height: 50, rotation: 0 } });
    g.addNode(rect, frame.id);

    const getWorldBounds = (id: string): Bounds => {
      const n = g.getNode(id)!;
      const parent = g.getParent(id);
      const px = parent ? parent.components.transform.x : 0;
      const py = parent ? parent.components.transform.y : 0;
      return {
        x: px + n.components.transform.x,
        y: py + n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };

    expect(hitTest(g, { x: 15, y: 15 }, getWorldBounds)).toBe(rect.id);
    expect(hitTest(g, { x: 200, y: 200 }, getWorldBounds)).toBe(frame.id);
    expect(hitTest(g, { x: 600, y: 600 }, getWorldBounds)).toBeNull();
  });

  it('skips invisible nodes', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0,
      y: 0,
      width: 100,
      height: 100, rotation: 0 } });
    g.addNode(rect);
    g.updateComponent(rect.id, 'appearance', { visible: false });

    const getWorldBounds = (id: string): Bounds => {
      const n = g.getNode(id)!;
      return {
        x: n.components.transform.x,
        y: n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };

    expect(hitTest(g, { x: 50, y: 50 }, getWorldBounds)).toBeNull();
  });
});

describe('hitTest — slice outline', () => {
  function bounds(g: ReturnType<typeof createStandaloneSceneGraph>) {
    return (id: string): Bounds => {
      const n = g.getNode(id)!;
      return {
        x: n.components.transform.x,
        y: n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };
  }

  it('returns null for a click in the slice interior', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6)).toBeNull();
  });

  it('returns slice id for a click on the outline (inside tolerance band)', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 2 }, bounds(g), 6)).toBe(slice.id);
    expect(hitTest(g, { x: 50, y: -2 }, bounds(g), 6)).toBe(slice.id);
    expect(hitTest(g, { x: 99, y: 50 }, bounds(g), 6)).toBe(slice.id);
  });

  it('returns null far outside the slice', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(slice);
    expect(hitTest(g, { x: 200, y: 200 }, bounds(g), 6)).toBeNull();
  });

  it('with tolerance 0, only the exact outline is hit', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(slice);
    expect(hitTest(g, { x: 1, y: 50 }, bounds(g), 0)).toBeNull();
  });

  it('click through slice picks the node beneath when present', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(rect);
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6)).toBe(rect.id);
    expect(hitTest(g, { x: 50, y: 2 }, bounds(g), 6)).toBe(slice.id);
  });

  it('fullHitIds promotes a slice interior to a hit target (selected-drag case)', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(rect);
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(slice);

    // Without selection — interior click falls through to rect (existing behavior)
    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6)).toBe(rect.id);

    // With slice in fullHitIds — interior click resolves to the slice
    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6, new Set([slice.id]))).toBe(slice.id);
  });

  it('fullHitIds does not affect unselected slices', () => {
    const g = createStandaloneSceneGraph();
    const sliceA = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(sliceA);
    const sliceB = createNode('slice', { transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 } });
    g.addNode(sliceB);

    // Only sliceB is in fullHitIds. Point (75,75) is in both slices' interiors.
    // sliceB wins (it's on top and is in fullHitIds). sliceA stays click-through.
    expect(hitTest(g, { x: 75, y: 75 }, bounds(g), 6, new Set([sliceB.id]))).toBe(sliceB.id);
  });
});

describe('hitTest — candidateIds filtering', () => {
  function bounds(g: ReturnType<typeof createStandaloneSceneGraph>) {
    return (id: string): Bounds => {
      const n = g.getNode(id)!;
      const parent = g.getParent(id);
      const px = parent ? parent.components.transform.x : 0;
      const py = parent ? parent.components.transform.y : 0;
      return {
        x: px + n.components.transform.x,
        y: py + n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };
  }

  it('omitting candidateIds behaves identically to before', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 } });
    g.addNode(frame);
    const rect = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    g.addNode(rect, frame.id);

    // Same expectations as the canonical "deepest node" test, no candidate arg.
    expect(hitTest(g, { x: 15, y: 15 }, bounds(g))).toBe(rect.id);
    expect(hitTest(g, { x: 200, y: 200 }, bounds(g))).toBe(frame.id);
    expect(hitTest(g, { x: 600, y: 600 }, bounds(g))).toBeNull();

    // Explicit undefined is the same as omitting it.
    expect(hitTest(g, { x: 15, y: 15 }, bounds(g), 0, undefined, undefined)).toBe(rect.id);
  });

  it('excluding the true topmost hit from candidates skips it', () => {
    const g = createStandaloneSceneGraph();
    const back = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(back);
    const front = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(front);

    // Both cover (50,50); `front` is on top → topmost hit without filtering.
    expect(hitTest(g, { x: 50, y: 50 }, bounds(g))).toBe(front.id);

    // Candidate set excludes `front`. Its bounds check is skipped, so the hit
    // falls through to `back` (which IS a candidate).
    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined, new Set([back.id]))).toBe(back.id);
  });

  it('with the correct candidate set the topmost is returned', () => {
    const g = createStandaloneSceneGraph();
    const back = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(back);
    const front = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(front);

    // The spatial index at the point would return both — pass both.
    expect(
      hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined, new Set([back.id, front.id])),
    ).toBe(front.id);
  });

  it('empty candidate set → no node passes the bounds check → null', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(rect);

    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined, new Set())).toBeNull();
  });

  it('never asks a non-candidate for its contour', () => {
    const g = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: true,
            vertices: [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => ({
              x: x!,
              y: y!,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight' as const,
            })),
          },
        ],
      },
    });
    g.addNode(path);

    // A graph that counts every read of the node's contour. `hitTest` reaches
    // the graph through these three verbs and no others.
    let contourReads = 0;
    const watched = {
      getRootIds: () => g.getRootIds(),
      getChildIds: (parentId: string | null) => g.getChildIds(parentId),
      getNode: (nodeId: string) => {
        const node = g.getNode(nodeId);
        if (node === undefined || nodeId !== path.id) return node;
        return {
          ...node,
          components: {
            ...node.components,
            get path() {
              contourReads++;
              return node.components.path;
            },
          },
        };
      },
    } as unknown as ReturnType<typeof createStandaloneSceneGraph>;

    // (50,50) is squarely on the path — but it is not a candidate, so nothing
    // about its shape is ever computed.
    expect(hitTest(watched, { x: 50, y: 50 }, bounds(g), 0, undefined, new Set())).toBeNull();
    expect(contourReads).toBe(0);

    // Named as a candidate, the same point resolves — through the contour.
    expect(
      hitTest(watched, { x: 50, y: 50 }, bounds(g), 0, undefined, new Set([path.id])),
    ).toBe(path.id);
    expect(contourReads).toBeGreaterThan(0);
  });
});

describe('hitTest — the shape, not the box around it', () => {
  function worldBox(g: ReturnType<typeof createStandaloneSceneGraph>) {
    return (id: string): Bounds => getNodeVisualBounds(g, id);
  }

  it('a click beside a rotated rectangle reaches what is behind it', () => {
    const g = createStandaloneSceneGraph();
    const behind = createNode('rect', {
      transform: { x: -100, y: -100, width: 400, height: 400, rotation: 0 },
    });
    g.addNode(behind);
    const turned = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    g.addNode(turned);

    // The turned square's own centre is on it.
    expect(hitTest(g, { x: 50, y: 50 }, worldBox(g))).toBe(turned.id);
    // Its turned corner reaches past the unturned box, and is on it too.
    expect(hitTest(g, { x: 50, y: -15 }, worldBox(g))).toBe(turned.id);
    // The corner of its bounding box is empty: the click lands on what is behind.
    expect(hitTest(g, { x: 5, y: 5 }, worldBox(g))).toBe(behind.id);
    expect(hitTest(g, { x: 95, y: 95 }, worldBox(g))).toBe(behind.id);
  });

  it('a click in the notch between a star’s arms reaches what is behind it', () => {
    const g = createStandaloneSceneGraph();
    const behind = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(behind);
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(star);

    expect(hitTest(g, { x: 100, y: 100 }, worldBox(g))).toBe(star.id);
    // Beside the topmost arm, well inside the star's box, the star is not there.
    expect(hitTest(g, { x: 30, y: 12 }, worldBox(g))).toBe(behind.id);
    expect(hitTest(g, { x: 170, y: 12 }, worldBox(g))).toBe(behind.id);
  });

  it('a click through an even-odd path’s hole reaches what is behind it', () => {
    const ring = (points: readonly (readonly [number, number])[]) => ({
      closed: true,
      vertices: points.map(([x, y]) => ({
        x: x!,
        y: y!,
        handleIn: null,
        handleOut: null,
        vertexType: 'straight' as const,
      })),
    });
    const scene = (fillRule: 'nonzero' | 'evenodd') => {
      const g = createStandaloneSceneGraph();
      const behind = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      g.addNode(behind);
      const holed = createNode('path', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        path: {
          fillRule,
          subPaths: [
            ring([[0, 0], [100, 0], [100, 100], [0, 100]]),
            ring([[30, 30], [70, 30], [70, 70], [30, 70]]),
          ],
        },
      });
      g.addNode(holed);
      return { g, behind, holed };
    };

    // The SAME point on the SAME geometry: through the hole under even-odd, and
    // on the path under nonzero, where the co-wound inner ring is not a hole.
    const even = scene('evenodd');
    expect(hitTest(even.g, { x: 50, y: 50 }, worldBox(even.g))).toBe(even.behind.id);
    const non = scene('nonzero');
    expect(hitTest(non.g, { x: 50, y: 50 }, worldBox(non.g))).toBe(non.holed.id);
    // Between the rings the path takes the click either way.
    expect(hitTest(even.g, { x: 10, y: 50 }, worldBox(even.g))).toBe(even.holed.id);
  });

  it('a text block still selects from anywhere in its box', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    });
    g.addNode(text);

    // Nothing is drawn at (99, 39) — it is between the letters and the corner —
    // and it still selects the block.
    expect(hitTest(g, { x: 99, y: 39 }, worldBox(g))).toBe(text.id);
    expect(hitTest(g, { x: 50, y: 20 }, worldBox(g))).toBe(text.id);
    expect(hitTest(g, { x: 101, y: 20 }, worldBox(g))).toBeNull();
  });

  it('gives a container the same rule as anything else — a rounded frame is round', () => {
    // Container rules are unchanged (which containers are hittable, body versus
    // name, and the entry guard all live above this function), but a container's
    // BODY is now its contour like anything else's. A frame's rounded corner is
    // the visible case, and this pins it as intended rather than incidental.
    const g = createStandaloneSceneGraph();
    const behind = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(behind);
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(40) },
    });
    g.addNode(frame);

    expect(hitTest(g, { x: 50, y: 50 }, worldBox(g))).toBe(frame.id);
    expect(hitTest(g, { x: 50, y: 2 }, worldBox(g))).toBe(frame.id);
    // The square corner the radius cut away belongs to whatever is behind it.
    expect(hitTest(g, { x: 2, y: 2 }, worldBox(g))).toBe(behind.id);
  });

  it('keeps the caller’s widened box as a grab affordance OUTSIDE the shape', () => {
    const g = createStandaloneSceneGraph();
    const turned = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    g.addNode(turned);

    const widened = (id: string): Bounds => {
      const b = getNodeVisualBounds(g, id);
      return { x: b.x - 60, y: b.y - 60, width: b.width + 120, height: b.height + 120 };
    };
    // Clear of the turned square's own reach (which stops at y ≈ -20.7), and
    // still granted, because the caller widened the box that far and the pick
    // padding is not this change's to remove.
    expect(hitTest(g, { x: 50, y: -50 }, widened)).toBe(turned.id);
    // But INSIDE the shape's own reach the shape decides, however wide the box.
    expect(hitTest(g, { x: 5, y: 5 }, widened)).toBeNull();
  });
});

