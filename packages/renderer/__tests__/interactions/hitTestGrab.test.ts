/**
 * hitTestGrab — the body grab resolver. Every element is grabbable from within
 * `GRAB_HIT_PADDING` SCREEN px (constant at any zoom) OF THE SHAPE IT DRAWS, so
 * anything is easy to grab. Twin of `hitTestLabel`; both share the one
 * `GRAB_HIT_PADDING` knob. Assertions are relative to the constant so they hold
 * whatever its value.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  nodeWorldAffine,
  SpatialIndex,
  WorldTransformCache,
  type ViewportState,
} from '@repo/engine/geometry';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { hitTestGrab } from '../../src/interactions/helpers/hitTestGrab';
import { hoverContourVertices } from '../../src/render-core/chrome/hoverContour';
import { collectHoverChrome } from '../../src/render-core/chrome/collectHoverChrome';
import { drawnScene } from '../../src/rendering/helpers/presenceSceneGraph';
import { dragPresence } from '../_gesturePresence';
import { GRAB_HIT_PADDING, SLICE_OUTLINE_HIT_PX } from '../../src/config';

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'a' });
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
  return { graph, spatialIndex };
}
const vp1: ViewportState = { x: 0, y: 0, scale: 1 };
const none = new Set<string>();
const RIGHT = 100; // the rect's right edge (world x)

describe('hitTestGrab — GRAB_HIT_PADDING widens the hit region', () => {
  it.each([0.1, 1, 2])(
    'grabs an unselected body from ten screen pixels outside at zoom %s',
    (scale) => {
      const { graph, spatialIndex } = setup();
      const viewport = { x: 0, y: 0, scale };
      expect(
        hitTestGrab(
          graph,
          { x: 100 + 10 / scale, y: 50 },
          viewport,
          spatialIndex,
          none,
        ),
      ).toBe('a');
      expect(
        hitTestGrab(
          graph,
          { x: 100 + 10.01 / scale, y: 50 },
          viewport,
          spatialIndex,
          none,
        ),
      ).toBeNull();
    },
  );

  it('a point INSIDE the element hits it', () => {
    const { graph, spatialIndex } = setup();
    expect(hitTestGrab(graph, { x: 50, y: 50 }, vp1, spatialIndex, none)).toBe('a');
  });

  it('a point just OUTSIDE the edge but within the padding still hits', () => {
    const { graph, spatialIndex } = setup();
    expect(hitTestGrab(graph, { x: RIGHT + (GRAB_HIT_PADDING - 1), y: 50 }, vp1, spatialIndex, none)).toBe('a');
  });

  it('a point beyond the padding does NOT hit', () => {
    const { graph, spatialIndex } = setup();
    expect(hitTestGrab(graph, { x: RIGHT + (GRAB_HIT_PADDING + 2), y: 50 }, vp1, spatialIndex, none)).toBeNull();
  });

  it('the padding is constant SCREEN px — its world reach halves at 2x zoom', () => {
    const { graph, spatialIndex } = setup();
    const vp2: ViewportState = { x: 0, y: 0, scale: 2 };
    const reach = GRAB_HIT_PADDING / 2; // screen px → world units at scale 2
    expect(hitTestGrab(graph, { x: RIGHT + (reach + 0.5), y: 50 }, vp2, spatialIndex, none)).toBeNull();
    expect(hitTestGrab(graph, { x: RIGHT + (reach - 0.5), y: 50 }, vp2, spatialIndex, none)).toBe('a');
  });

  it('measures the allowance as a straight line, so a corner is rounded', () => {
    const { graph, spatialIndex } = setup();
    // Off the bottom-right corner by the SAME amount on each axis. The allowance
    // is a DISTANCE to the shape, so what decides is the straight line from the
    // corner — not the larger of the two axes. `beyond` is comfortably within
    // the padding on each axis, which is exactly what a rectangular pad used to
    // grant and what a distance refuses.
    const within = (GRAB_HIT_PADDING * 0.9) / Math.SQRT2;
    const beyond = (GRAB_HIT_PADDING * 1.1) / Math.SQRT2;
    expect(beyond).toBeLessThan(GRAB_HIT_PADDING);
    expect(
      hitTestGrab(graph, { x: RIGHT + within, y: RIGHT + within }, vp1, spatialIndex, none),
    ).toBe('a');
    expect(
      hitTestGrab(graph, { x: RIGHT + beyond, y: RIGHT + beyond }, vp1, spatialIndex, none),
    ).toBeNull();
  });

  it('does not reach across a gap wide enough to see', () => {
    // Two rects four paddings apart. Neither halo comes near the middle.
    const graph = createStandaloneSceneGraph();
    const gap = GRAB_HIT_PADDING * 4;
    graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'L' });
    graph.addNode({ ...createNode('rect', { transform: { x: 100 + gap, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'R' });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    expect(hitTestGrab(graph, { x: 100 + gap / 2, y: 50 }, vp1, spatialIndex, none)).toBeNull();
  });

  it('does not let a small shape be grabbed from far away', () => {
    // A 2×2 speck. The allowance is the same as everywhere else — it is not a
    // proportion of the element, so a tiny thing does not get a big target.
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect', { transform: { x: 100, y: 100, width: 2, height: 2, rotation: 0 } }), id: 'speck' });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    expect(hitTestGrab(graph, { x: 102 + (GRAB_HIT_PADDING - 1), y: 101 }, vp1, spatialIndex, none)).toBe('speck');
    expect(hitTestGrab(graph, { x: 102 + GRAB_HIT_PADDING * 3, y: 101 }, vp1, spatialIndex, none)).toBeNull();
  });
});

describe('hitTestGrab — an element is grabbed where it is drawn', () => {
  function turned(rotation: number, width: number, height: number) {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width, height, rotation } }),
      id: 'a',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    return { graph, spatialIndex };
  }

  it('grabs a turned element far outside the box it would occupy unturned', () => {
    // A 400×20 bar turned 45°: its own far end sits ~64 units below the box the
    // bar occupies unturned — many times the pick padding — and the pointer is
    // squarely ON the bar there.
    const { graph, spatialIndex } = turned(45, 400, 20);
    expect(hitTestGrab(graph, { x: 133, y: -64 }, vp1, spatialIndex, none)).toBe('a');
  });

  it('still grabs a hairline from the padding beside it', () => {
    // A line is one unit tall and carries a 1-unit centred stroke, so the shape
    // it draws is half a unit either side of it. The pick padding is what makes
    // it grabbable at all, and it must survive this change.
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('line', { transform: { x: 0, y: 50, width: 200, height: 1, rotation: 0 } }),
      id: 'a',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    expect(hitTestGrab(graph, { x: 100, y: 50.5 }, vp1, spatialIndex, none)).toBe('a');
    expect(
      hitTestGrab(graph, { x: 100, y: 51 + (GRAB_HIT_PADDING - 1) }, vp1, spatialIndex, none),
    ).toBe('a');
    expect(
      hitTestGrab(graph, { x: 100, y: 51 + (GRAB_HIT_PADDING + 2) }, vp1, spatialIndex, none),
    ).toBeNull();
  });

  it('grabs nothing in the empty corner of a turned element’s bounding box', () => {
    const { graph, spatialIndex } = turned(45, 100, 100);
    // Dead centre of the turned square.
    expect(hitTestGrab(graph, { x: 50, y: 50 }, vp1, spatialIndex, none)).toBe('a');
    // Inside its bounding box, well clear of the square itself and of the pad.
    expect(hitTestGrab(graph, { x: 5, y: 5 }, vp1, spatialIndex, none)).toBeNull();
    expect(hitTestGrab(graph, { x: 95, y: 95 }, vp1, spatialIndex, none)).toBeNull();
  });

  /**
   * A point `distance` units outside the upper-left edge of a 45°-turned
   * 100×100 square centred on (50,50), along that edge's own normal. The edge
   * crosses the up-left diagonal at the centre less the 50-unit apothem, and
   * stepping `d` along the diagonal moves `d·cos45` off the edge — so the
   * offset is scaled to make `distance` the real perpendicular reach.
   */
  function offTurnedEdge(distance: number): { x: number; y: number } {
    const edge = 50 - 50 * Math.SQRT1_2 - distance * Math.SQRT1_2;
    return { x: edge, y: edge };
  }

  it('a turned element keeps its allowance along its own drawn edges', () => {
    // The allowance is a distance to the outline, so it follows the element
    // round: a pointer just off a 45° square's own edge grabs it exactly as it
    // would beside an unturned one, and a pointer past the allowance does not.
    const { graph, spatialIndex } = turned(45, 100, 100);
    expect(
      hitTestGrab(graph, offTurnedEdge(GRAB_HIT_PADDING - 1), vp1, spatialIndex, none),
    ).toBe('a');
    expect(
      hitTestGrab(graph, offTurnedEdge(GRAB_HIT_PADDING + 2), vp1, spatialIndex, none),
    ).toBeNull();
  });

  it('a turned element is grabbable from just past its CORNER too', () => {
    // A 100×100 square turned 45° about (50,50) reaches its topmost point at
    // (50, 50 − 50·√2) — a corner with nothing behind it, like a star's tip.
    const { graph, spatialIndex } = turned(45, 100, 100);
    const tip = 50 - 50 * Math.SQRT2;
    expect(
      hitTestGrab(graph, { x: 50, y: tip - (GRAB_HIT_PADDING - 1) }, vp1, spatialIndex, none),
    ).toBe('a');
    expect(
      hitTestGrab(graph, { x: 50, y: tip - (GRAB_HIT_PADDING + 2) }, vp1, spatialIndex, none),
    ).toBeNull();
  });

  it('the allowance around a turned element is constant SCREEN px', () => {
    // The same reading as the axis-aligned zoom case, but through the CONTOUR:
    // it is the viewport that turns 5 screen px into a world reach, wherever
    // that reach is measured from.
    const { graph, spatialIndex } = turned(45, 100, 100);
    const vp2: ViewportState = { x: 0, y: 0, scale: 2 };
    const reach = GRAB_HIT_PADDING / 2; // screen px → world units at scale 2
    expect(hitTestGrab(graph, offTurnedEdge(reach - 0.5), vp2, spatialIndex, none)).toBe('a');
    expect(hitTestGrab(graph, offTurnedEdge(reach + 0.5), vp2, spatialIndex, none)).toBeNull();
  });

  it('grabs a star by the tip of an arm, from just outside it', () => {
    // The topmost arm of a 200×200 star ends at (100, 0) — a point, with no
    // area behind it to widen the target. The allowance is what makes it
    // grabbable, and it is the same allowance every other shape gets.
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('star', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } }),
      id: 'a',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    expect(hitTestGrab(graph, { x: 100, y: -(GRAB_HIT_PADDING - 1) }, vp1, spatialIndex, none)).toBe('a');
    expect(hitTestGrab(graph, { x: 100, y: -(GRAB_HIT_PADDING + 2) }, vp1, spatialIndex, none)).toBeNull();
    // Diagonally off the tip, the reach is the straight line to it — the same
    // rounded corner an edge gets, on a vertex the shape narrows to.
    const diagonal = (GRAB_HIT_PADDING * 1.1) / Math.SQRT2;
    expect(diagonal).toBeLessThan(GRAB_HIT_PADDING);
    expect(hitTestGrab(graph, { x: 100 + diagonal, y: -diagonal }, vp1, spatialIndex, none)).toBeNull();
    // Beside the arm, where the star is not, the allowance does not fill the notch.
    expect(hitTestGrab(graph, { x: 60, y: 20 }, vp1, spatialIndex, none)).toBeNull();
  });

  it('grabs a zero-area path along its length', () => {
    // Two anchors and no area at all: the fill is degenerate, so the only thing
    // this path offers a pointer is its hairline and the allowance around it.
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('path', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        path: {
          fillRule: 'nonzero',
          subPaths: [
            {
              closed: false,
              vertices: [
                { x: 0, y: 100, handleIn: null, handleOut: null, vertexType: 'straight' },
                { x: 200, y: 100, handleIn: null, handleOut: null, vertexType: 'straight' },
              ],
            },
          ],
        },
      }),
      id: 'a',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    // Along its length, on it and within the allowance either side of it.
    expect(hitTestGrab(graph, { x: 30, y: 100 }, vp1, spatialIndex, none)).toBe('a');
    expect(hitTestGrab(graph, { x: 170, y: 100 + GRAB_HIT_PADDING }, vp1, spatialIndex, none)).toBe('a');
    expect(hitTestGrab(graph, { x: 170, y: 100 - GRAB_HIT_PADDING }, vp1, spatialIndex, none)).toBe('a');
    // Beyond it, nothing — and past its end, nothing either.
    expect(hitTestGrab(graph, { x: 170, y: 100 + GRAB_HIT_PADDING + 2 }, vp1, spatialIndex, none)).toBeNull();
    expect(hitTestGrab(graph, { x: 200 + GRAB_HIT_PADDING + 2, y: 100 }, vp1, spatialIndex, none)).toBeNull();
  });
});

describe('hitTestGrab — a node that draws no contour keeps its box', () => {
  /**
   * The four world corners a 200 × 40 block at (100, 100) turned 45° is drawn
   * with. Worked out from the placement by hand rather than read back out of
   * the renderer, so the tests below pin a fixed answer instead of whatever the
   * code currently computes.
   */
  const drawnCorners = [
    [143.4314575050762, 35.14718625761429],
    [284.8528137423857, 176.5685424949238],
    [256.5685424949238, 204.8528137423857],
    [115.14718625761429, 63.4314575050762],
  ] as const;

  it('gives a text block the same allowance, measured the same way', () => {
    // Text has no contour of its own: its BOX is its shape, gaps between the
    // letters included. The allowance around it is the one distance everything
    // else gets, so a corner is rounded here too.
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('text', { transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 } }),
      id: 't',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    expect(hitTestGrab(graph, { x: 99, y: 39 }, vp1, spatialIndex, none)).toBe('t');
    expect(hitTestGrab(graph, { x: 100 + (GRAB_HIT_PADDING - 1), y: 20 }, vp1, spatialIndex, none)).toBe('t');
    expect(hitTestGrab(graph, { x: 100 + GRAB_HIT_PADDING + 2, y: 20 }, vp1, spatialIndex, none)).toBeNull();
    const diagonal = (GRAB_HIT_PADDING * 1.1) / Math.SQRT2;
    expect(diagonal).toBeLessThan(GRAB_HIT_PADDING);
    expect(
      hitTestGrab(graph, { x: 100 + diagonal, y: 40 + diagonal }, vp1, spatialIndex, none),
    ).toBeNull();
  });

  /**
   * …and the box is the one it is DRAWN in. That 200 × 40 block turned 45° is a
   * diamond with the corners above; the upright rectangle (100, 100)–(300, 140)
   * that its origin and size describe is somewhere else and almost entirely
   * empty.
   */
  it('grabs a turned block on the block, and outlines the same block on hover', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('text', {
        transform: { x: 100, y: 100, width: 200, height: 40, rotation: 45 },
      }),
      id: 't',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    // What hover traces.
    const outline = hoverContourVertices(
      graph.getNode('t')!,
      nodeWorldAffine(graph, 't'),
    );
    expect(outline).not.toBeNull();
    for (const [index, [x, y]] of drawnCorners.entries()) {
      expect(outline![index]!.ax).toBeCloseTo(x, 6);
      expect(outline![index]!.ay).toBeCloseTo(y, 6);
    }

    // What a click takes: those same corners, and nothing in the empty upright
    // rectangle the box rule used to hand out.
    for (const [x, y] of drawnCorners) {
      expect(hitTestGrab(graph, { x, y }, vp1, spatialIndex, none)).toBe('t');
    }
    expect(hitTestGrab(graph, { x: 200, y: 120 }, vp1, spatialIndex, none)).toBe('t');
    expect(hitTestGrab(graph, { x: 299, y: 101 }, vp1, spatialIndex, none)).toBeNull();
    expect(hitTestGrab(graph, { x: 110, y: 105 }, vp1, spatialIndex, none)).toBeNull();
  });

  /**
   * …and it stays the same block while a gesture is HOLDING it somewhere else.
   *
   * The outline has always been drawn from the live gesture and the grab used to
   * be measured against the committed document, so the two agreed only inside
   * the element's pre-gesture footprint. Both now read the scene as drawn, so
   * the block the outline traces is the block the pointer takes — and the
   * committed footprint, where nothing is painted any more, takes nothing.
   *
   * The corners are the SAME diamond as above, carried 400 to the right: a drag
   * is a translation, so it moves each of them by exactly that and no more.
   */
  it('grabs the block where a live drag is holding it, and outlines it there', () => {
    const heldCorners = [
      [543.4314575050762, 35.14718625761429],
      [684.8528137423857, 176.5685424949238],
      [656.5685424949238, 204.8528137423857],
      [515.14718625761429, 63.4314575050762],
    ] as const;

    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('text', {
        transform: { x: 100, y: 100, width: 200, height: 40, rotation: 45 },
      }),
      id: 't',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    const presence = dragPresence(graph, 't', 500, 100);
    const wtc = new WorldTransformCache();

    // What hover traces — the production collector, not a re-derivation of it.
    const outline = collectHoverChrome({
      hoveredId: 't',
      tool: 'move',
      graph,
      presence: { getLocalPresence: () => presence } as never,
      worldTransformCache: wtc,
    });
    expect(outline).not.toBeNull();
    for (const [index, [x, y]] of heldCorners.entries()) {
      expect(outline!.contour[index]!.ax).toBeCloseTo(x, 6);
      expect(outline!.contour[index]!.ay).toBeCloseTo(y, 6);
    }

    // What a click takes: the very same corners.
    const { graph: live, unindexed } = drawnScene(graph, wtc, presence);
    for (const [x, y] of heldCorners) {
      expect(
        hitTestGrab(live, { x, y }, vp1, spatialIndex, none, undefined, unindexed),
      ).toBe('t');
    }
    // And the place it was committed, where nothing is drawn any more.
    for (const [x, y] of drawnCorners) {
      expect(
        hitTestGrab(live, { x, y }, vp1, spatialIndex, none, undefined, unindexed),
      ).toBeNull();
    }
  });
});

describe('hitTestGrab — a slice keeps its own outline allowance', () => {
  function withSlice() {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }),
      id: 's',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    return { graph, spatialIndex };
  }

  it('is grabbed within SLICE_OUTLINE_HIT_PX of its outline and no further', () => {
    const { graph, spatialIndex } = withSlice();
    // Either side of the outline, inside the band.
    expect(hitTestGrab(graph, { x: 50, y: -(SLICE_OUTLINE_HIT_PX - 2) }, vp1, spatialIndex, none)).toBe('s');
    expect(hitTestGrab(graph, { x: 50, y: SLICE_OUTLINE_HIT_PX - 2 }, vp1, spatialIndex, none)).toBe('s');
    // Out to the far edge of the band — which is WIDER than the body allowance,
    // so the candidate pre-filter has to be sized by it and not by the pad.
    expect(hitTestGrab(graph, { x: 50, y: -(SLICE_OUTLINE_HIT_PX - 0.5) }, vp1, spatialIndex, none)).toBe('s');
    // Two units PAST it: the body allowance does not add to a slice's band, so
    // this is interior and click-through.
    expect(hitTestGrab(graph, { x: 50, y: SLICE_OUTLINE_HIT_PX + 2 }, vp1, spatialIndex, none)).toBeNull();
  });

  it('stays click-through in its interior', () => {
    const { graph, spatialIndex } = withSlice();
    expect(hitTestGrab(graph, { x: 50, y: 50 }, vp1, spatialIndex, none)).toBeNull();
  });
});

describe('hitTestGrab — the NEAREST element wins where two paddings overlap', () => {
  // A on the left (right edge x=100), B on the right (left edge x=106): a 6-unit
  // gap, narrower than 2×GRAB_HIT_PADDING, so both haloes cover the middle. B is
  // added LAST → topmost in z-order, which a plain padded hit-test would return
  // for ANY point in the overlap. The nearest-wins logic must beat that.
  function twoRects() {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'A' });
    graph.addNode({ ...createNode('rect', { transform: { x: 106, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'B' });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    return { graph, spatialIndex };
  }

  it('grabs the LEFT rect when the pointer is closer to it — beating z-order', () => {
    const { graph, spatialIndex } = twoRects();
    // x=102: 2 from A (edge 100), 4 from B (edge 106) → A is nearer, though B is on top.
    expect(hitTestGrab(graph, { x: 102, y: 50 }, vp1, spatialIndex, none)).toBe('A');
  });

  it('grabs the RIGHT rect when the pointer is closer to it', () => {
    const { graph, spatialIndex } = twoRects();
    // x=104: 4 from A, 2 from B → B is nearer.
    expect(hitTestGrab(graph, { x: 104, y: 50 }, vp1, spatialIndex, none)).toBe('B');
  });

  it('a pointer inside the LEFT rect grabs it even with the RIGHT rect on top nearby', () => {
    const { graph, spatialIndex } = twoRects();
    // Distance 0 to A → un-padded exact hit, regardless of B being topmost.
    expect(hitTestGrab(graph, { x: 50, y: 50 }, vp1, spatialIndex, none)).toBe('A');
  });

  it('gives an exact tie to the topmost of the two', () => {
    // A gap of exactly two paddings, so its midpoint is the same distance from
    // both edges and both are within the allowance. Nearest cannot separate
    // them, and z-order decides — B was added last.
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'A' });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100 + GRAB_HIT_PADDING * 2, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'B',
    });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

    expect(hitTestGrab(graph, { x: 100 + GRAB_HIT_PADDING, y: 50 }, vp1, spatialIndex, none)).toBe('B');
    // A hair towards A breaks the tie, so it is the tie that produced B and not
    // a blanket preference for whatever is on top.
    expect(hitTestGrab(graph, { x: 100 + GRAB_HIT_PADDING - 0.5, y: 50 }, vp1, spatialIndex, none)).toBe('A');
  });

  it('skips a NEARER non-grabbable (invisible) element and grabs the farther visible one', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', { transform: { x: 104, y: 0, width: 100, height: 100, rotation: 0 }, appearance: { visible: false } }),
      id: 'inv',
    });
    graph.addNode({ ...createNode('rect', { transform: { x: 106, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'vis' });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    // x=103: 1px from 'inv' (invisible → hitTest skips it), 3px from 'vis' → the
    // probe advances past the nearer non-grabbable one and grabs 'vis'.
    expect(hitTestGrab(graph, { x: 103, y: 50 }, vp1, spatialIndex, none)).toBe('vis');
  });
});

describe('hitTestGrab — padding does not reach a child through its frame body', () => {
  // Frame 'f' [0,0,200,200] with a small child 'c' [20,20,20,20] (world) inside it.
  // A pointer a few px OUTSIDE 'c' but INSIDE 'f' sits on the frame body (distance 0
  // to 'f'), so the closest probe is exact and grabs the FRAME, not the child — the
  // padding never reaches past what the pointer is already on top of. Guards against
  // a regression to a blanket full-pad hit that would grab the child.
  it('grabs the frame, not the child just beside the pointer inside it', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } }), id: 'f' });
    graph.addNode({ ...createNode('rect', { transform: { x: 20, y: 20, width: 20, height: 20, rotation: 0 } }), id: 'c' }, 'f');
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    // (43,30): 3px right of 'c'’s right edge (40), well inside 'f'.
    expect(hitTestGrab(graph, { x: 43, y: 30 }, vp1, spatialIndex, none)).toBe('f');
  });
});

describe('hitTestGrab — a frame with a child, beside a rect: nearest OUTER edge wins', () => {
  // Frame 'f' [0,0,100,100] holding a child 'c', and a standalone rect 'r'
  // [106,0,100,100] to the right — a 6-unit gap, both haloes covering the middle.
  // A pointer in the gap grabs whichever OUTER edge is closer; the child stays deep
  // inside 'f' and never wins from outside. 'r' is added last → topmost, so this
  // also confirms nearest beats z-order across a frame/rect pair.
  function frameBesideRect() {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'f' });
    graph.addNode({ ...createNode('rect', { transform: { x: 20, y: 20, width: 60, height: 60, rotation: 0 } }), id: 'c' }, 'f');
    graph.addNode({ ...createNode('rect', { transform: { x: 106, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'r' });
    const spatialIndex = new SpatialIndex();
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    return { graph, spatialIndex };
  }

  it('grabs the FRAME when the gap pointer is closer to it — not its child, not the rect', () => {
    const { graph, spatialIndex } = frameBesideRect();
    // x=102: 2 from the frame edge (100), 4 from the rect edge (106).
    expect(hitTestGrab(graph, { x: 102, y: 50 }, vp1, spatialIndex, none)).toBe('f');
  });

  it('grabs the RECT when the gap pointer is closer to it', () => {
    const { graph, spatialIndex } = frameBesideRect();
    // x=104: 4 from the frame edge, 2 from the rect edge.
    expect(hitTestGrab(graph, { x: 104, y: 50 }, vp1, spatialIndex, none)).toBe('r');
  });
});
