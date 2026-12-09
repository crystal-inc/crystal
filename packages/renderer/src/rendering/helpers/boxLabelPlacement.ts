/**
 * WHERE A LABEL ATTACHED TO AN ORIENTED BOX GOES — the one answer, shared by
 * everything that has to agree about it.
 *
 * A canvas label hangs off a box: a container's name, a selection's size badge,
 * whatever comes next. Four things then have to agree about where it is — the
 * pixels render-core paints, the rectangle a click has to land in, the bounds
 * the collision pass compares, and the length the ellipsis is measured against.
 * They agreed while every box was upright, because "the top-left corner, lifted
 * a little" means the same thing in four places. They stopped agreeing the
 * moment a box turned: the local top-left corner is on the side of a
 * quarter-turned frame and underneath a half-turned one, and each layer was
 * finding it again for itself.
 *
 * WHAT IS SHARED IS THE PLACEMENT, not the extent, and the difference is worth
 * knowing. Every consumer takes the anchor, the tangent, the normal and the gap
 * from here. How BIG the label then is comes from whoever measured the text:
 * TypeScript measures a canvas INK box and render-core the font's LINE box.
 * Both put the quad's near side at the same place and the baseline a descent in
 * from it, so the painted pixels are unaffected — but the click quad and the
 * collision box come out as the ink box TRANSLATED, low by the difference
 * between the two descents. MEASURED against the bundled Inter: 2.51 CSS px at
 * 11 px and 2.74 at 12 px for a label with no descenders, and near zero for one
 * that has them, so the error also VARIES BY STRING.
 *
 * Clicking never misses on it — `GRAB_HIT_PADDING` is 10 px and absorbs the
 * whole of it with room to spare. The collision pass has no such padding and is
 * narrowly exposed, and `projectLabelBoxes`' 3 DEVICE px would not cover it at
 * dpr 2, which is worth knowing before that module is wired to anything.
 *
 * The fix is NOT the `measureLabel` readback, whatever an older note here said:
 * that readback returns an advance width and no height at all. It is to state
 * the line box, which for this font is exactly `fontSize × 2478/2048` — the one
 * typeface chrome labels are ever drawn in.
 *
 * So a consumer states what it WANTS — a visual side, where along that side,
 * how far outside — and this module answers with the geometry. Nothing else
 * chooses a corner.
 *
 * THE MODEL. A box is four transformed corners in LOCAL order (top-left,
 * top-right, bottom-right, bottom-left) and therefore four directed edges in
 * the same order: local top, right, bottom, left. That order exists only so a
 * tie has one answer; it does not decide anything visual. Each edge carries the
 * unit normal pointing AWAY from the box centre, and the requested visual side
 * is a screen direction — top is up, bottom is down. The edge whose outward
 * normal points most nearly that way wins, and an exact tie keeps the earlier
 * edge in local order.
 *
 * PAIRED OVERLAYS ASK ONCE. A frame's name and its size badge must end up on
 * opposite sides of the same box, and two independent contests do not promise
 * that: at an exact diagonal both are ties, and both resolve to the first edge
 * in local order — which are not opposite edges. `resolveOppositeBoxLabelPlacement`
 * therefore runs the ONE contest and takes the geometric opposite of its result.
 *
 * READABILITY IS OURS, NOT THE EDGE'S. Following an edge literally puts text
 * upside down for half of every turn. The tangent is normalized into the
 * readable half-plane instead — reversed by half a turn whenever it would point
 * backwards — so glyphs are never mirrored and never inverted, and `start` /
 * `end` reverse with it so a label stays on the corner the caller meant. A
 * label may still be slanted or vertical, because its edge is.
 *
 * WORLD IN, WORLD OUT. Resolution runs in world space and the result is carried
 * to the renderer as a world anchor plus two unit directions. The viewport is a
 * positive uniform scale and a translation, so it maps a direction to itself and
 * an angle to itself: resolving on projected corners would pick the same edge,
 * the same tangent and the same angle. Only lengths change, which is why
 * `projectBoxLabelPlacement` exists and why the gap is stated in CSS pixels and
 * applied after projection — chrome keeps its size while the canvas zooms.
 *
 * NOT GUARDED BY THE CANONICAL-TRANSFORM RULE, deliberately. That rule exists to
 * stop a SECOND converter appearing — one that agrees with `transformAffine` on
 * every rectangle and diverges silently once a node is sheared. This file cannot
 * become one: it has exactly one geometry input, the canonical call itself, and
 * everything after that is read OUT of the corners it returned. The `atan2` is a
 * text angle reported from a tangent, not a basis built from an angle. It also
 * could not be listed even if one wanted to, since the rule bans `atan2` outright.
 */
import {
  boundsFromPoints,
  getRotatedCornersWorld,
  type Bounds,
  type Point,
  type ViewportState,
} from '@repo/engine/geometry';

/** A side of the screen, not of the box: `top` is up however the box is turned. */
export type VisualSide = 'top' | 'right' | 'bottom' | 'left';

/** Where along the readable edge the label is anchored. */
export type EdgeAlign = 'start' | 'center' | 'end';

/** Which edge in LOCAL order: 0 top, 1 right, 2 bottom, 3 left. */
export type LabelEdgeIndex = 0 | 1 | 2 | 3;

/** The box a label hangs off: a world box plus the two angles that turn it. */
export interface OrientedLabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Degrees, the engine's unit. */
  readonly rotation: number;
  /** Degrees, the engine's unit. A shear moves the corners; it is not optional. */
  readonly skew: number;
}

/** What a consumer asks for: a side, a position along it, and a clearance. */
export interface BoxLabelPlacementRequest {
  readonly side: VisualSide;
  readonly align: EdgeAlign;
  /** CSS pixels, applied along the outward normal AFTER projection. */
  readonly gapPx: number;
}

/**
 * The resolved placement, in WORLD space — the record the chrome wire carries.
 *
 * `gapPx` rides along in CSS pixels rather than world units on purpose: it is
 * the one metric that must not scale with the canvas, so it stays unprojected
 * until the moment it is applied.
 */
export interface BoxLabelPlacement {
  readonly edgeIndex: LabelEdgeIndex;
  /** The aligned point ON the chosen edge — no gap applied yet. */
  readonly anchor: Point;
  /** Unit direction the text reads along. */
  readonly tangent: Point;
  /** Unit direction away from the box, perpendicular to the edge. */
  readonly normal: Point;
  /**
   * The tangent's angle in radians, always within `(-π/2, π/2]`.
   *
   * Published as the readability CONTRACT rather than as an input: nothing
   * downstream consumes it. Both the quad and the renderer's own frame are
   * built from the tangent directly, which is the same statement without a
   * trip through an angle. It is here so "never upside down" is a value that
   * can be asserted rather than a claim about a pair of vectors.
   */
  readonly angleRad: number;
  readonly align: EdgeAlign;
  readonly gapPx: number;
  /** The chosen edge's length in WORLD units — the ellipsis budget, unprojected. */
  readonly edgeLength: number;
}

/** The same placement in screen space: the frame paint and hit testing share. */
export interface ScreenBoxLabelPlacement {
  readonly anchor: Point;
  readonly tangent: Point;
  readonly normal: Point;
  readonly angleRad: number;
  readonly align: EdgeAlign;
  readonly gapPx: number;
  /** The chosen edge's length in screen pixels — what ellipsis is measured against. */
  readonly edgeLengthPx: number;
}

/** The painted extent of a label: text alone, or a badge's whole padded shape. */
export interface LabelContentSize {
  readonly width: number;
  readonly height: number;
}

/** A label's screen footprint: the oriented quad it occupies, and its AABB. */
export interface BoxLabelBounds {
  /** Corners in a consistent winding, starting at the near-start corner. */
  readonly quad: readonly [Point, Point, Point, Point];
  /** The quad's axis-aligned bounds — the collision broad phase. */
  readonly aabb: Bounds;
}

/** Screen direction of each visual side (screen y points down). */
const SIDE_DIRECTION: Record<VisualSide, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

const EDGE_INDICES: readonly LabelEdgeIndex[] = [0, 1, 2, 3];

/**
 * How close two edges' scores have to be to count as tied.
 *
 * Zero would make the tie-break unreachable exactly where it exists to be used.
 * A box turned to a diagonal has two edges leaning equally toward the requested
 * side, and in real arithmetic their scores are the same number — but the
 * corners reach the comparison through `Math.cos`/`Math.sin`, so at 135° they
 * differ in the last bit and the contest is settled by rounding rather than by
 * the stated rule. Worse, the ECMAScript spec lets an engine's `cos` differ by
 * an ulp, so which edge that is would not be a property of Crystal.
 *
 * The scores are dot products of unit vectors, so this is an absolute tolerance
 * on a bounded quantity, and about eleven orders of magnitude below the
 * smallest rotation anyone can express — near a diagonal it is under 1e-10 of a
 * degree.
 *
 * It is NOT a bound on the corner arithmetic's own error, which is absolute in
 * world units and divided by the edge length, so it grows with distance from
 * the origin and shrinks with the size of the box. MEASURED: a 1 × 1 box at
 * world (1e8, 1e8) is decided by rounding again from about 1e-9 of a degree off
 * the diagonal. That costs nothing — the two candidates are tied to within a
 * billionth of a degree, so either is the same picture, and a search over
 * 200,000 such boxes found the chosen edge never once scored below the best
 * available. The tolerance buys determinism where it is reachable, which is at
 * the exact diagonal every real box can be turned to.
 */
const EDGE_SCORE_TIE_EPSILON = 1e-12;

/**
 * The two perpendiculars of a direction, on a screen whose y points DOWN.
 *
 * They are named because a label's geometry needs both, one sign apart, in
 * three separate places — and three hand-written `(-y, x)` / `(y, -x)` pairs
 * are three chances to write the one you did not mean, with nothing to catch it
 * but a picture. Read them facing ALONG the direction: for the top edge of an
 * upright box, read left to right, `turnLeft` is up — out of the box — and
 * `turnRight` is down, the way the glyphs stand.
 */
function turnLeft(v: Point): Point {
  return { x: v.y, y: -v.x };
}

function turnRight(v: Point): Point {
  return { x: -v.y, y: v.x };
}

interface EdgeGeometry {
  readonly from: Point;
  readonly to: Point;
  readonly tangent: Point;
  readonly normal: Point;
  readonly length: number;
}

/** A box measured once: its four edges, in local order, `null` where collapsed. */
type BoxEdges = Readonly<Record<LabelEdgeIndex, EdgeGeometry | null>>;

/**
 * Measure `box` once: transform its corners, then take each edge's direction,
 * outward normal and length. `null` when the corners are not usable at all.
 *
 * Both the contest and the placement read from this, so a resolve transforms
 * the box once and measures each edge once. It matters less for the arithmetic
 * than for the answer: two measurements of one edge is two chances to disagree
 * about it, which is the whole failure this module exists to end.
 *
 * A normal is the perpendicular pointing away from the box centre. Where the
 * centre lies exactly ON an edge — a box collapsed to a line, so both
 * perpendiculars are equally "away" — it falls back to the one a well-wound box
 * would have given, rather than to whichever way the dot product rounded.
 *
 * The corners carry the whole validity check. Every non-finite field of the box
 * reaches them: a bad coordinate lands in the translation, a bad size in the
 * centre it is measured about, a bad angle in the matrix — so a separate
 * per-field guard would be a second statement of the same test that could only
 * ever agree with it.
 */
function measureBox(box: OrientedLabelBox): BoxEdges | null {
  const corners = getRotatedCornersWorld(
    box.x,
    box.y,
    box.width,
    box.height,
    box.rotation,
    box.skew,
  );
  return measureBoxCorners(corners);
}

/** Measure already placed affine corners without decomposing ancestor transforms. */
function measureBoxCorners(corners: readonly Point[]): BoxEdges | null {
  if (corners.length !== 4) return null;
  if (!corners.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
    return null;
  }

  const centre = {
    x: (corners[0]!.x + corners[1]!.x + corners[2]!.x + corners[3]!.x) / 4,
    y: (corners[0]!.y + corners[1]!.y + corners[2]!.y + corners[3]!.y) / 4,
  };

  const measured = {} as Record<LabelEdgeIndex, EdgeGeometry | null>;
  for (const index of EDGE_INDICES) {
    const from = corners[index]!;
    const to = corners[(index + 1) % 4]!;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    // `> 0` alone would admit an infinite edge, which two finite corners can
    // still produce at the far end of the float range.
    if (!(length > 0) || !Number.isFinite(length)) {
      measured[index] = null;
      continue;
    }

    const tangent = { x: dx / length, y: dy / length };
    const outward = turnLeft(tangent);
    const away =
      outward.x * ((from.x + to.x) / 2 - centre.x) +
      outward.y * ((from.y + to.y) / 2 - centre.y);
    const normal = away < 0 ? { x: -outward.x, y: -outward.y } : outward;
    measured[index] = { from, to, tangent, normal, length };
  }
  return measured;
}

/**
 * The edge leaning most nearly toward the requested visual side, or `null` when
 * the box offers none with any length.
 *
 * One dot product per edge. The comparison keeps the earlier edge in local order
 * unless a later one is clear of it by more than the tie tolerance, which is
 * what makes the stated tie-break reachable at a diagonal.
 */
function selectVisualEdge(
  edges: BoxEdges,
  side: VisualSide,
): LabelEdgeIndex | null {
  const want = SIDE_DIRECTION[side];
  let best: LabelEdgeIndex | null = null;
  let bestScore = -Infinity;
  for (const index of EDGE_INDICES) {
    const edge = edges[index];
    if (edge === null) continue;
    const score = edge.normal.x * want.x + edge.normal.y * want.y;
    if (score > bestScore + EDGE_SCORE_TIE_EPSILON) {
      bestScore = score;
      best = index;
    }
  }
  return best;
}

/**
 * Does this tangent need reversing to read forwards? The readable half-plane is
 * `(-90°, +90°]`: a tangent pointing left is turned around, and the ambiguous
 * vertical is resolved to `+90°` (reading down the screen) from both sides.
 */
function readsBackwards(tangent: Point): boolean {
  return tangent.x < 0 || (tangent.x === 0 && tangent.y < 0);
}

/** Place a label on one measured edge — the shared tail of both entry points. */
function placeOnEdge(
  edge: EdgeGeometry,
  edgeIndex: LabelEdgeIndex,
  request: BoxLabelPlacementRequest,
): BoxLabelPlacement {
  const flipped = readsBackwards(edge.tangent);
  const tangent = flipped
    ? { x: -edge.tangent.x, y: -edge.tangent.y }
    : edge.tangent;
  // `start` and `end` are read off the READABLE tangent, so reversing it swaps
  // which end of the edge each one means.
  const from = flipped ? edge.to : edge.from;
  const to = flipped ? edge.from : edge.to;
  const anchor =
    request.align === 'start'
      ? from
      : request.align === 'end'
        ? to
        : {
            x: (edge.from.x + edge.to.x) / 2,
            y: (edge.from.y + edge.to.y) / 2,
          };

  return {
    edgeIndex,
    // Copied rather than shared: an anchor that IS one of the box's corner
    // objects would hand every consumer a reference into this measurement.
    anchor: { x: anchor.x, y: anchor.y },
    tangent,
    normal: edge.normal,
    angleRad: Math.atan2(tangent.y, tangent.x),
    align: request.align,
    gapPx: request.gapPx,
    edgeLength: edge.length,
  };
}

/** Resolve `request`'s side, then place on the edge `pick` names relative to it. */
function resolveRelativeToVisualSide(
  box: OrientedLabelBox,
  request: BoxLabelPlacementRequest,
  pick: (resolved: LabelEdgeIndex) => LabelEdgeIndex,
): BoxLabelPlacement | null {
  const edges = measureBox(box);
  if (edges === null) return null;
  const resolved = selectVisualEdge(edges, request.side);
  if (resolved === null) return null;
  // Opposite edges of a parallelogram are the same length, so the one `pick`
  // names is measurable whenever the contest found one to name it from.
  const chosen = pick(resolved);
  const edge = edges[chosen];
  return edge === null ? null : placeOnEdge(edge, chosen, request);
}

const SAME_EDGE = (index: LabelEdgeIndex): LabelEdgeIndex => index;
const OPPOSITE_EDGE = (index: LabelEdgeIndex): LabelEdgeIndex =>
  ((index + 2) % 4) as LabelEdgeIndex;

/**
 * Where a label sits on `box` for the requested visual side, in world space, or
 * `null` when the box offers no eligible edge (non-finite, or with no length in
 * any direction). A consumer that gets `null` emits no label.
 */
export function resolveBoxLabelPlacement(
  box: OrientedLabelBox,
  request: BoxLabelPlacementRequest,
): BoxLabelPlacement | null {
  return resolveRelativeToVisualSide(box, request, SAME_EDGE);
}

/** The same placement rule for complete affine corners in local box order. */
export function resolveBoxLabelPlacementFromCorners(
  corners: readonly Point[],
  request: BoxLabelPlacementRequest,
): BoxLabelPlacement | null {
  const edges = measureBoxCorners(corners);
  if (edges === null) return null;
  const index = selectVisualEdge(edges, request.side);
  if (index === null) return null;
  const edge = edges[index];
  return edge === null ? null : placeOnEdge(edge, index, request);
}

/**
 * Where a label sits on the edge OPPOSITE the one `request.side` resolves to.
 *
 * This is how a paired overlay stays paired. Asking for the opposite SIDE is not
 * the same question: at an exact diagonal both contests tie, and both keep the
 * first edge in local order, which leaves the pair adjacent rather than
 * opposite. One contest and a `+2` cannot do that.
 */
export function resolveOppositeBoxLabelPlacement(
  box: OrientedLabelBox,
  request: BoxLabelPlacementRequest,
): BoxLabelPlacement | null {
  return resolveRelativeToVisualSide(box, request, OPPOSITE_EDGE);
}

/**
 * Carry a placement into screen space. The viewport is a positive uniform scale
 * and a pan, so the directions and the angle survive untouched and only the
 * anchor and the edge budget move; the gap stays in CSS pixels because it is
 * about the label, not about the canvas.
 */
export function projectBoxLabelPlacement(
  placement: BoxLabelPlacement,
  viewport: ViewportState,
): ScreenBoxLabelPlacement {
  return {
    anchor: {
      x: placement.anchor.x * viewport.scale + viewport.x,
      y: placement.anchor.y * viewport.scale + viewport.y,
    },
    tangent: placement.tangent,
    normal: placement.normal,
    angleRad: placement.angleRad,
    align: placement.align,
    gapPx: placement.gapPx,
    edgeLengthPx: placement.edgeLength * viewport.scale,
  };
}

/**
 * The screen footprint of a label of `content` size at `placement`: the oriented
 * quad it paints into, and that quad's axis-aligned bounds.
 *
 * The content sits entirely outside the edge — its nearest side is the gap away
 * along the outward normal and it extends further out from there — and it runs
 * along the readable tangent from the anchor, centred on it, or back to it.
 *
 * The quad is expressed in the label's own frame: `x` along the tangent, `y`
 * along the glyphs' own downward direction. Those two are the same frame the
 * renderer paints in, which is what makes "where it is drawn" and "where it can
 * be clicked" one derivation rather than two.
 */
export function boxLabelBounds(
  placement: ScreenBoxLabelPlacement,
  content: LabelContentSize,
): BoxLabelBounds {
  const { anchor, tangent, normal, gapPx, align } = placement;
  // The glyphs' own down direction. It is parallel to the normal — either sign
  // of it — because the tangent runs along the edge and the normal crosses it.
  const down = turnRight(tangent);
  const outward = down.x * normal.x + down.y * normal.y >= 0 ? 1 : -1;

  const near = outward * gapPx;
  const far = outward * (gapPx + content.height);
  const y0 = Math.min(near, far);
  const y1 = Math.max(near, far);
  const x0 =
    align === 'start'
      ? 0
      : align === 'center'
        ? -content.width / 2
        : -content.width;
  const x1 = x0 + content.width;

  const at = (x: number, y: number): Point => ({
    x: anchor.x + tangent.x * x + down.x * y,
    y: anchor.y + tangent.y * x + down.y * y,
  });
  const quad: [Point, Point, Point, Point] = [
    at(x0, y0),
    at(x1, y0),
    at(x1, y1),
    at(x0, y1),
  ];

  return { quad, aabb: boundsFromPoints(quad) };
}

/**
 * Is `point` inside `quad`, forgiven `padding` screen pixels on every side?
 *
 * The quad is a rectangle that has been turned, so the test is done in the
 * rectangle's OWN frame: carry the point there and compare it against
 * `[0, width] × [0, height]` grown by the padding on all four sides. That is a
 * MITRED inflation — a corner reaches a little further than the padding — which
 * is exactly what inflating an upright rectangle's four numbers used to do,
 * kept identical now that the rectangle can be turned.
 *
 * WHY THE FRAME AND NOT FOUR HALF-PLANES. Four half-planes are the same test
 * while the rectangle has area, and they come apart the moment it does not: an
 * edge of zero length has no direction to take a normal from, so the constraint
 * it should have imposed cannot be stated and is simply absent. Two of them
 * vanish for a label of zero width and the "label" becomes an infinite strip
 * across the canvas; all four vanish for a label of no size at all and every
 * point on the canvas is inside it. Both are reachable — a name edited down to
 * nothing measures zero wide, and a host with no 2-D canvas measures every
 * label that way — and both would steal clicks from whatever is really under
 * the pointer, invisibly, because a label with no text is never drawn. Deriving
 * the frame instead degrades properly: a degenerate rectangle keeps its axes,
 * its extent along them goes to zero, and the padding is all that is left.
 */
export function labelQuadContains(
  quad: readonly [Point, Point, Point, Point],
  point: Point,
  padding: number,
): boolean {
  // The rectangle's own axes, as the quad's construction lays them out: corner
  // 0 → 1 runs along the text, corner 0 → 3 across it.
  const alongX = quad[1].x - quad[0].x;
  const alongY = quad[1].y - quad[0].y;
  const acrossX = quad[3].x - quad[0].x;
  const acrossY = quad[3].y - quad[0].y;
  const width = Math.hypot(alongX, alongY);
  const height = Math.hypot(acrossX, acrossY);

  // A collapsed side leaves no direction to read off it, so take the one the
  // other side implies. With both collapsed the quad is a point and any frame
  // will do — the test is then the padding alone, which is the right answer.
  let ux: Point;
  let uy: Point;
  if (width > 0) {
    ux = { x: alongX / width, y: alongY / width };
    uy = turnRight(ux);
  } else if (height > 0) {
    uy = { x: acrossX / height, y: acrossY / height };
    ux = turnLeft(uy);
  } else {
    ux = { x: 1, y: 0 };
    uy = { x: 0, y: 1 };
  }

  const dx = point.x - quad[0].x;
  const dy = point.y - quad[0].y;
  const along = dx * ux.x + dy * ux.y;
  const across = dx * uy.x + dy * uy.y;
  return (
    along >= -padding &&
    along <= width + padding &&
    across >= -padding &&
    across <= height + padding
  );
}
