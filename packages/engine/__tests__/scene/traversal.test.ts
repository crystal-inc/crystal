import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import { hitTest, nodeHitDistance } from '../../src/scene/traversal';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator, uniformValue } from '@repo/shared';
import { createDefaultStroke } from '@repo/paint';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});
describe('hitTest', () => {
  it('clips descendant hits at each transformed clip boundary without clipping the parent', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 45 },
      children: { clipContent: true },
    });
    const child = createNode('rect', {
      transform: { x: 80, y: 30, width: 80, height: 40, rotation: 0 },
    });
    g.addNode(frame);
    g.addNode(child, frame.id);

    expect(hitTest(g, { x: 210, y: 210 })).toBeNull();

    g.updateComponent(frame.id, 'children', { clipContent: false });
    expect(hitTest(g, { x: 210, y: 210 })).toBe(child.id);
  });

  it('clips descendant hits to a rounded frame silhouette', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: true },
      cornerRadius: { cornerRadius: uniformValue(40) },
    });
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.addNode(child, frame.id);

    expect(hitTest(g, { x: 2, y: 2 })).toBeNull();
    expect(hitTest(g, { x: 50, y: 2 })).toBe(child.id);

    g.updateComponent(frame.id, 'children', { clipContent: false });
    expect(hitTest(g, { x: 2, y: 2 })).toBe(child.id);
  });

  it('picks the innermost layer inside a deeply nested frame', () => {
    const graph = createStandaloneSceneGraph();
    const depth = 6000;
    graph.batchUpdate(() => {
      for (let i = 0; i < depth; i++) {
        const node = createTestNode('frame', { children: { clipContent: false } });
        node.id = String(i);
        graph.addNode(node, i === 0 ? null : String(i - 1));
      }
    });
    const leaf = String(depth - 1);
    expect(hitTest(graph, { x: 1, y: 1 }, 0, undefined, new Set([leaf]))).toBe(leaf);
    graph.destroy();
  });

  it('returns the deepest node at a point', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    g.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    expect(hitTest(g, { x: 15, y: 15 })).toBe(rect.id);
    expect(hitTest(g, { x: 200, y: 200 })).toBe(frame.id);
    expect(hitTest(g, { x: 600, y: 600 })).toBeNull();
  });

  it('skips invisible nodes', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);
    g.updateComponent(rect.id, 'appearance', { visible: false });

    expect(hitTest(g, { x: 50, y: 50 })).toBeNull();
  });

  it('keeps transparent absolute children hittable and honors auto-layout stacking', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          stacking: 'first-on-top',
          strokesIncludedInLayout: true,
        },
      },
    });
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 0,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'absolute',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    const last = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'absolute',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    g.addNode(frame);
    g.addNode(first, frame.id);
    g.addNode(last, frame.id);

    expect(hitTest(g, { x: 50, y: 50 })).toBe(first.id);

    g.updateComponent(first.id, 'appearance', { visible: false });
    expect(hitTest(g, { x: 50, y: 50 })).toBe(last.id);
  });
});

describe('hitTest — slice outline', () => {
  it('returns null for a click in the slice interior', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 50 }, 6)).toBeNull();
  });

  it('returns slice id for a click on the outline (inside tolerance band)', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 2 }, 6)).toBe(slice.id);
    expect(hitTest(g, { x: 50, y: -2 }, 6)).toBe(slice.id);
    expect(hitTest(g, { x: 99, y: 50 }, 6)).toBe(slice.id);
  });

  it('returns null far outside the slice', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);
    expect(hitTest(g, { x: 200, y: 200 }, 6)).toBeNull();
  });

  it('with tolerance 0, only the exact outline is hit', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);
    expect(hitTest(g, { x: 1, y: 50 }, 0)).toBeNull();
  });

  it('click through slice picks the node beneath when present', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 50 }, 6)).toBe(rect.id);
    expect(hitTest(g, { x: 50, y: 2 }, 6)).toBe(slice.id);
  });

  it('fullHitIds promotes a slice interior to a hit target (selected-drag case)', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);

    // Without selection — interior click falls through to rect (existing behavior)
    expect(hitTest(g, { x: 50, y: 50 }, 6)).toBe(rect.id);

    // With slice in fullHitIds — interior click resolves to the slice
    expect(hitTest(g, { x: 50, y: 50 }, 6, new Set([slice.id]))).toBe(slice.id);
  });

  it('fullHitIds does not affect unselected slices', () => {
    const g = createStandaloneSceneGraph();
    const sliceA = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(sliceA);
    const sliceB = createNode('slice', {
      transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(sliceB);

    // Only sliceB is in fullHitIds. Point (75,75) is in both slices' interiors.
    // sliceB wins (it's on top and is in fullHitIds). sliceA stays click-through.
    expect(hitTest(g, { x: 75, y: 75 }, 6, new Set([sliceB.id]))).toBe(
      sliceB.id,
    );
  });
});

describe('hitTest — candidateIds filtering', () => {
  it('omitting candidateIds behaves identically to before', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    g.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // Same expectations as the canonical "deepest node" test, no candidate arg.
    expect(hitTest(g, { x: 15, y: 15 })).toBe(rect.id);
    expect(hitTest(g, { x: 200, y: 200 })).toBe(frame.id);
    expect(hitTest(g, { x: 600, y: 600 })).toBeNull();

    // Explicit undefined is the same as omitting it.
    expect(hitTest(g, { x: 15, y: 15 }, 0, undefined, undefined)).toBe(rect.id);
  });

  it('excluding the true topmost hit from candidates skips it', () => {
    const g = createStandaloneSceneGraph();
    const back = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(back);
    const front = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(front);

    // Both cover (50,50); `front` is on top → topmost hit without filtering.
    expect(hitTest(g, { x: 50, y: 50 })).toBe(front.id);

    // Candidate set excludes `front`. Its bounds check is skipped, so the hit
    // falls through to `back` (which IS a candidate).
    expect(hitTest(g, { x: 50, y: 50 }, 0, undefined, new Set([back.id]))).toBe(
      back.id,
    );
  });

  it('with the correct candidate set the topmost is returned', () => {
    const g = createStandaloneSceneGraph();
    const back = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(back);
    const front = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(front);

    // The spatial index at the point would return both — pass both.
    expect(
      hitTest(g, { x: 50, y: 50 }, 0, undefined, new Set([back.id, front.id])),
    ).toBe(front.id);
  });

  it('visits only candidate ancestor branches while preserving front-to-back order', () => {
    const g = createStandaloneSceneGraph();
    for (let i = 0; i < 150; i++) {
      g.addNode({
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: `rect-${i}`,
      });
    }
    const getNode = vi.spyOn(g, 'getNode');
    expect(
      hitTest(
        g,
        { x: 50, y: 50 },
        0,
        undefined,
        new Set(['rect-20', 'rect-90']),
      ),
    ).toBe('rect-90');
    expect(getNode.mock.calls.length).toBeLessThan(12);
    getNode.mockRestore();
  });

  it('empty candidate set → no node passes the bounds check → null', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);

    expect(hitTest(g, { x: 50, y: 50 }, 0, undefined, new Set())).toBeNull();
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
            vertices: [
              [0, 0],
              [100, 0],
              [100, 100],
              [0, 100],
            ].map(([x, y]) => ({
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
    expect(
      hitTest(watched, { x: 50, y: 50 }, 0, undefined, new Set()),
    ).toBeNull();
    expect(contourReads).toBe(0);

    // Named as a candidate, the same point resolves — through the contour.
    expect(
      hitTest(watched, { x: 50, y: 50 }, 0, undefined, new Set([path.id])),
    ).toBe(path.id);
    expect(contourReads).toBeGreaterThan(0);
  });
});

describe('hitTest — the shape, not the box around it', () => {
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
    expect(hitTest(g, { x: 50, y: 50 })).toBe(turned.id);
    // Its turned corner reaches past the unturned box, and is on it too.
    expect(hitTest(g, { x: 50, y: -15 })).toBe(turned.id);
    // The corner of its bounding box is empty: the click lands on what is behind.
    expect(hitTest(g, { x: 5, y: 5 })).toBe(behind.id);
    expect(hitTest(g, { x: 95, y: 95 })).toBe(behind.id);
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

    expect(hitTest(g, { x: 100, y: 100 })).toBe(star.id);
    // Beside the topmost arm, well inside the star's box, the star is not there.
    expect(hitTest(g, { x: 30, y: 12 })).toBe(behind.id);
    expect(hitTest(g, { x: 170, y: 12 })).toBe(behind.id);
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
            ring([
              [0, 0],
              [100, 0],
              [100, 100],
              [0, 100],
            ]),
            ring([
              [30, 30],
              [70, 30],
              [70, 70],
              [30, 70],
            ]),
          ],
        },
      });
      g.addNode(holed);
      return { g, behind, holed };
    };

    // The SAME point on the SAME geometry: through the hole under even-odd, and
    // on the path under nonzero, where the co-wound inner ring is not a hole.
    const even = scene('evenodd');
    expect(hitTest(even.g, { x: 50, y: 50 })).toBe(even.behind.id);
    const non = scene('nonzero');
    expect(hitTest(non.g, { x: 50, y: 50 })).toBe(non.holed.id);
    // Between the rings the path takes the click either way.
    expect(hitTest(even.g, { x: 10, y: 50 })).toBe(even.holed.id);
  });

  it('a text block still selects from anywhere in its box', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    });
    g.addNode(text);

    // Nothing is drawn at (99, 39) — it is between the letters and the corner —
    // and it still selects the block.
    expect(hitTest(g, { x: 99, y: 39 })).toBe(text.id);
    expect(hitTest(g, { x: 50, y: 20 })).toBe(text.id);
    expect(hitTest(g, { x: 101, y: 20 })).toBeNull();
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

    expect(hitTest(g, { x: 50, y: 50 })).toBe(frame.id);
    expect(hitTest(g, { x: 50, y: 2 })).toBe(frame.id);
    // The square corner the radius cut away belongs to whatever is behind it.
    expect(hitTest(g, { x: 2, y: 2 })).toBe(behind.id);
  });
});

describe('hitTest — the allowance follows the shape', () => {
  it('forgives a near miss along a turned element’s own drawn edge', () => {
    const g = createStandaloneSceneGraph();
    const turned = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    g.addNode(turned);

    // The diamond's upper-left edge lies on x + y = 100 − 50·√2; stepping along
    // the diagonal moves a point off it by cos45 of the step.
    const edge = 100 - 50 * Math.SQRT2;
    const at = (away: number) => {
      const c = edge / 2 - away * Math.SQRT1_2;
      return { x: c, y: c };
    };
    expect(hitTest(g, at(4), 0, undefined, undefined, 5)).toBe(turned.id);
    expect(hitTest(g, at(6), 0, undefined, undefined, 5)).toBeNull();
    // And the empty corner of its bounding box stays empty: the allowance is a
    // distance to the shape, so a box the shape does not fill grants nothing.
    expect(hitTest(g, { x: 5, y: 5 }, 0, undefined, undefined, 5)).toBeNull();
  });

  it('gives a node with no contour the same distance around its box', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    });
    g.addNode(text);

    const tol = 6;
    expect(hitTest(g, { x: 104, y: 20 }, 0, undefined, undefined, tol)).toBe(
      text.id,
    );
    expect(
      hitTest(g, { x: 108, y: 20 }, 0, undefined, undefined, tol),
    ).toBeNull();
    // Off the corner it is the straight line, not the larger axis: 5 and 5 away
    // on the two axes is 7.07 away, which is past a reach of 6 — even though
    // each axis alone is within it.
    expect(
      hitTest(g, { x: 105, y: 45 }, 0, undefined, undefined, tol),
    ).toBeNull();
    expect(hitTest(g, { x: 104, y: 44 }, 0, undefined, undefined, tol)).toBe(
      text.id,
    );
  });

  it('leaves a slice’s band to its own tolerance', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);

    // Two units outside the outline, with a 6-unit slice band: hit either way.
    expect(hitTest(g, { x: 50, y: -2 }, 6, undefined, undefined, 0)).toBe(
      slice.id,
    );
    // Nine units outside it: past the slice's own band, and a grab allowance of
    // twenty does not stretch it.
    expect(
      hitTest(g, { x: 50, y: -9 }, 6, undefined, undefined, 20),
    ).toBeNull();
    // Nor does it make the interior grabbable.
    expect(
      hitTest(g, { x: 50, y: 50 }, 6, undefined, undefined, 20),
    ).toBeNull();
  });
});

describe('nodeHitDistance — one statement of what a node offers a pointer', () => {
  it('is the distance to the shape, and hitTest is that distance against its reach', () => {
    const g = createStandaloneSceneGraph();
    const turned = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    g.addNode(turned);

    const corner = { x: 5, y: 5 };
    const measured = nodeHitDistance(g, turned.id, corner);
    expect(measured).toBeCloseTo((100 - 50 * Math.SQRT2 - 10) / Math.SQRT2, 6);
    // The two agree at the boundary, which is what lets a caller ORDER
    // candidates by this number and trust the probe that follows.
    expect(hitTest(g, corner, 0, undefined, undefined, measured)).toBe(
      turned.id,
    );
    expect(
      hitTest(g, corner, 0, undefined, undefined, measured * 0.99),
    ).toBeNull();
  });

  it('answers the same the second time, so a probe at its own measurement lands', () => {
    // Measure, then ask again with that measurement as the reach — which is
    // exactly what the grab resolver does. Anything that measured the node one
    // way and admitted it another would disagree in the last ulps and refuse
    // the very candidate it had just found.
    const g = createStandaloneSceneGraph();
    const turned = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    g.addNode(turned);

    const corner = { x: 50, y: 50 - 50 * Math.SQRT2 };
    const edge = 100 - 50 * Math.SQRT2;
    for (let away = 0; away <= 6; away += 0.25) {
      const probes = [
        { x: corner.x, y: corner.y - away },
        {
          x: edge / 2 - away * Math.SQRT1_2,
          y: edge / 2 - away * Math.SQRT1_2,
        },
      ];
      for (const probe of probes) {
        const measured = nodeHitDistance(g, turned.id, probe);
        expect(measured).toBeLessThan(Infinity);
        expect(hitTest(g, probe, 0, undefined, undefined, measured)).toBe(
          turned.id,
        );
      }
    }
  });

  it('says a slice is grabbable at no reach at all unless it already is', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(slice);

    expect(nodeHitDistance(g, slice.id, { x: 50, y: -2 }, 6)).toBe(0);
    expect(nodeHitDistance(g, slice.id, { x: 50, y: -9 }, 6)).toBe(Infinity);
    expect(nodeHitDistance(g, slice.id, { x: 50, y: 50 }, 6)).toBe(Infinity);
  });
});

/**
 * A block that draws no contour of its own — text, a group, a slice, an
 * instance — is grabbed by its BOX, and that is settled. But the box is the one
 * the block is DRAWN in, which is its own `width × height` carried by its
 * complete placement, and not an upright rectangle pinned to where its origin
 * projects to.
 *
 * Every world coordinate below is worked out by hand from the placement rather
 * than read back out of the graph, so a change to how a node is placed shows up
 * here as a failure instead of moving the probe along with the answer.
 */
describe('hitTest — a block with no contour is taken where it is DRAWN', () => {
  /**
   * The measured case: 200 × 40 at (100, 100), turned 45°, so its centre is
   * (200, 120) and its four drawn corners are these. Reported clickable in the
   * upright rectangle (100, 100)–(300, 140) — a region it shares only a sliver
   * of — while its hover outline traced these corners correctly.
   */
  const TURNED_TEXT = {
    transform: { x: 100, y: 100, width: 200, height: 40, rotation: 45 },
  } as const;
  const DRAWN_CORNERS = [
    { x: 143.4314575050762, y: 35.14718625761429 },
    { x: 284.8528137423857, y: 176.5685424949238 },
    { x: 256.5685424949238, y: 204.8528137423857 },
    { x: 115.14718625761429, y: 63.4314575050762 },
  ] as const;
  const DRAWN_CENTRE = { x: 200, y: 120 };

  /** A point `inset` world units in from a drawn corner, along the diagonal. */
  const insideCorner = (corner: { x: number; y: number }, inset: number) => ({
    x: corner.x + (DRAWN_CENTRE.x - corner.x) * inset,
    y: corner.y + (DRAWN_CENTRE.y - corner.y) * inset,
  });

  it('takes a turned text block on the block, and not in the upright rectangle beside it', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', TURNED_TEXT);
    g.addNode(text);

    // On the block: its centre, and just inside each of the four drawn corners.
    expect(hitTest(g, DRAWN_CENTRE)).toBe(text.id);
    for (const corner of DRAWN_CORNERS) {
      expect(hitTest(g, insideCorner(corner, 0.02))).toBe(text.id);
    }

    // (299, 101) is the measured point: inside the upright rectangle the click
    // used to take, and some 63 units from anything drawn.
    expect(hitTest(g, { x: 299, y: 101 })).toBeNull();
    // The other end of that same empty rectangle.
    expect(hitTest(g, { x: 110, y: 105 })).toBeNull();
    // And the block reaches well outside that rectangle, where it is drawn.
    expect(hitTest(g, { x: 150, y: 60 })).toBe(text.id);
    expect(hitTest(g, { x: 250, y: 190 })).toBe(text.id);
  });

  it('carries a group and an instance the same way', () => {
    // Neither draws a contour of its own — a group is reached through its
    // children and an instance paints its resolved subtree — so both fall back
    // to the box, and both must fall back to the box they are DRAWN in.
    for (const build of [
      () => createNode('group', TURNED_TEXT),
      () =>
        createNode('frame', {
          ...TURNED_TEXT,
          instance: { componentSetId: 'cs', variantId: 'v' },
        }),
    ]) {
      const g = createStandaloneSceneGraph();
      const node = build();
      g.addNode(node);

      expect(hitTest(g, DRAWN_CENTRE)).toBe(node.id);
      expect(hitTest(g, { x: 150, y: 60 })).toBe(node.id);
      expect(hitTest(g, { x: 299, y: 101 })).toBeNull();
      expect(hitTest(g, { x: 110, y: 105 })).toBeNull();
    }
  });

  it('turns a slice’s outline band with the slice', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', TURNED_TEXT);
    g.addNode(slice);

    const band = 6;
    // ON the turned outline: each drawn corner, and the midpoint of a drawn edge.
    for (const corner of DRAWN_CORNERS) {
      expect(hitTest(g, corner, band)).toBe(slice.id);
    }
    const edgeMidpoint = {
      x: (DRAWN_CORNERS[0]!.x + DRAWN_CORNERS[1]!.x) / 2,
      y: (DRAWN_CORNERS[0]!.y + DRAWN_CORNERS[1]!.y) / 2,
    };
    expect(hitTest(g, edgeMidpoint, band)).toBe(slice.id);

    // Its interior stays click-through, as it always has.
    expect(hitTest(g, DRAWN_CENTRE, band)).toBeNull();
    // And the upright rectangle's own outline is not the slice's outline: its
    // corner and the midpoints of its two short edges are all far outside the
    // band the slice is actually drawn with.
    expect(hitTest(g, { x: 299, y: 101 }, band)).toBeNull();
    expect(hitTest(g, { x: 300, y: 120 }, band)).toBeNull();
    expect(hitTest(g, { x: 100, y: 120 }, band)).toBeNull();
  });

  it('carries a skew', () => {
    // 100 × 40 at the origin, skewed 45°: the Y axis lands on (√2/2, √2/2), so
    // the block is the parallelogram (-14.14, 5.86) (85.86, 5.86)
    // (114.14, 34.14) (14.14, 34.14) — while its upright box is (0,0)–(100,40).
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0, skew: 45 },
    });
    g.addNode(text);

    expect(hitTest(g, { x: 50, y: 20 })).toBe(text.id);
    // Past the parallelogram's right edge but inside the upright box.
    expect(hitTest(g, { x: 5, y: 35 })).toBeNull();
    // Outside the upright box but on the block, at y = 30 it spans x ∈ [10, 110].
    expect(hitTest(g, { x: 109, y: 30 })).toBe(text.id);
  });

  it('carries a mirror without moving the block', () => {
    // Mirroring a box about its own centre is a symmetry of the region, so the
    // block a click takes must be exactly where it was. What this refuses is a
    // fix that reads the mirror as a displacement and slides the region off it.
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: {
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        rotation: 0,
        skew: 45,
        flipHorizontal: true,
      },
    });
    g.addNode(text);

    expect(hitTest(g, { x: 50, y: 20 })).toBe(text.id);
    expect(hitTest(g, { x: 5, y: 35 })).toBeNull();
    expect(hitTest(g, { x: 109, y: 30 })).toBe(text.id);
  });

  it('carries the block round a turned ancestor rather than projecting its origin', () => {
    // A 400 × 400 frame turned 90° maps a local point (px, py) to
    // (400 − py, px). Its 100 × 40 text child at the frame's origin is therefore
    // drawn in x ∈ [360, 400], y ∈ [0, 100] — while the child's projected
    // origin puts its upright box at (330, 30)–(430, 70).
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 90 },
    });
    g.addNode(frame);
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    });
    g.addNode(text, frame.id);

    expect(hitTest(g, { x: 380, y: 50 })).toBe(text.id);
    // Inside the child's projected upright box, outside the frame's own drawn
    // area entirely: nothing is there.
    expect(hitTest(g, { x: 420, y: 50 })).toBeNull();
    // Outside that box, on the child where it is drawn.
    expect(hitTest(g, { x: 380, y: 90 })).toBe(text.id);
  });

  it('measures the pointing allowance to that same block', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', TURNED_TEXT);
    g.addNode(text);

    // Straight out from the middle of the drawn top-left edge, along its normal
    // — which for a 45° turn is the (1, -1)/√2 direction.
    const edgeMidpoint = {
      x: (DRAWN_CORNERS[0]!.x + DRAWN_CORNERS[3]!.x) / 2,
      y: (DRAWN_CORNERS[0]!.y + DRAWN_CORNERS[3]!.y) / 2,
    };
    const off = (away: number) => ({
      x: edgeMidpoint.x - away * Math.SQRT1_2,
      y: edgeMidpoint.y - away * Math.SQRT1_2,
    });

    expect(nodeHitDistance(g, text.id, off(4))).toBeCloseTo(4, 6);
    expect(hitTest(g, off(4), 0, undefined, undefined, 5)).toBe(text.id);
    expect(hitTest(g, off(6), 0, undefined, undefined, 5)).toBeNull();
    // The empty upright rectangle is not brought within reach by the allowance.
    expect(
      hitTest(g, { x: 299, y: 101 }, 0, undefined, undefined, 5),
    ).toBeNull();
  });

  it('leaves an unturned block exactly as it is, stroke reach included', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      strokes: {
        strokes: [
          {
            ...createDefaultStroke(),
            weight: uniformValue(8),
            position: 'outside' as const,
            visible: true,
          },
        ],
      },
    });
    g.addNode(text);

    // An outside stroke of 8 reaches 8 world units past the box on every side,
    // and the box rule has always credited it.
    expect(hitTest(g, { x: -7, y: 20 })).toBe(text.id);
    expect(hitTest(g, { x: 107, y: 20 })).toBe(text.id);
    expect(hitTest(g, { x: -9, y: 20 })).toBeNull();
    expect(hitTest(g, { x: 109, y: 20 })).toBeNull();
  });

  it('does not hand the block its shadow, any more than a contour is handed one', () => {
    // A stroke is part of the element; an effect is something the element casts.
    // `nodeShapeDistance` has never credited effect padding around a contour, so
    // the box rule does not credit it either — one rule, whatever the element.
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      effects: {
        effects: [
          {
            type: 'dropShadow' as const,
            visible: true,
            radius: 20,
            spread: 0,
            offset: { x: 0, y: 0 },
            color: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      },
    });
    g.addNode(text);

    expect(hitTest(g, { x: 99, y: 39 })).toBe(text.id);
    expect(hitTest(g, { x: 110, y: 20 })).toBeNull();
  });
});
