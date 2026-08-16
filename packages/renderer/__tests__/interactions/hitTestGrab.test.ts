/**
 * hitTestGrab — the body grab resolver. Widens every element's hit region by
 * `GRAB_HIT_PADDING` SCREEN px (constant at any zoom) so anything is easy to
 * grab. Twin of `hitTestLabel`; both share the one `GRAB_HIT_PADDING` knob.
 * Assertions are relative to the constant so they hold whatever its value.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SpatialIndex, type ViewportState } from '@repo/engine/geometry';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { hitTestGrab } from '../../src/interactions/helpers/hitTestGrab';
import { GRAB_HIT_PADDING } from '../../src/config';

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

  it('grabs the element from OFF a corner when within the padding on EACH axis', () => {
    const { graph, spatialIndex } = setup();
    // (RIGHT + pad-1) on BOTH axes — off the bottom-right corner, within the pad on
    // each axis (max-axis distance pad-1 <= pad) even though the straight-line
    // distance (~1.4×) exceeds it. The padding is a rectangle, not a rounded blob.
    const off = RIGHT + (GRAB_HIT_PADDING - 1);
    expect(hitTestGrab(graph, { x: off, y: off }, vp1, spatialIndex, none)).toBe('a');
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

  it('a turned element loses its padding along its own edges — until CRY-119', () => {
    // KNOWN INTERIM STATE, pinned so it is a decision and not an accident. The
    // padding is still an axis-aligned box, and it now only grants a hit OUTSIDE
    // the element's whole reach. For a turned element that reach is its rotated
    // bounding box, which swallows the padded ring along each drawn edge: a
    // pointer two units off the edge of a 45° square grabs nothing, even though
    // the same pointer beside an UNTURNED square grabs it. Converting the pad
    // into a real distance to the contour is the next change, and it removes
    // this line.
    const { graph, spatialIndex } = turned(45, 100, 100);
    // The square's upper-left edge runs through (14.64, 14.64) — the centre less
    // the 50-unit apothem, along the up-left diagonal. Step two units out along
    // that edge's normal, and two units in.
    const edge = 50 - 50 * Math.SQRT1_2;
    const justOff = edge - 2 * Math.SQRT1_2;
    expect(hitTestGrab(graph, { x: justOff, y: justOff }, vp1, spatialIndex, none)).toBeNull();
    // Just INSIDE the same edge still grabs it, so the edge itself is where the
    // answer flips.
    const justOn = edge + 2 * Math.SQRT1_2;
    expect(hitTestGrab(graph, { x: justOn, y: justOn }, vp1, spatialIndex, none)).toBe('a');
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
