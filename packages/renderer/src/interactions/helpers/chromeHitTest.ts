/**
 * Screen-space hit-testing for selection chrome — the resize handles and the
 * off-corner rotation hot-zones. The gesture layer can pick a handle or rotation
 * gesture independently from the render pass that painted the chrome.
 *
 * All coordinates are screen-space px. The geometry (handle screen points +
 * corner outward vectors) is produced by the selection renderer each frame and
 * handed in — this module is pure, no engine/renderer state.
 */
import type {
  Point,
  HandlePosition,
  ViewportState,
} from '@repo/engine/geometry';
import {
  mapAffinePoint,
  screenDistanceToWorld,
  transformAffine,
} from '@repo/engine/geometry';
import {
  GRAB_HIT_PADDING,
  CORNER_RADIUS_HANDLE_HIT,
  SELECTION_HANDLE_SIZE,
  SELECTION_RESIZE_HIT_RADIUS,
  SELECTION_RESIZE_INSET,
  SELECTION_MOVE_MIN_SIZE,
  SELECTION_ROTATE_ZONE,
} from '../../config';
import { labelQuadContains } from '../../rendering/helpers/boxLabelPlacement';
import type { SelectionScopeBox } from '../../rendering/helpers/selectionScopeBoxes';

/** Scope index retained for gesture snapshots; shared controls use index zero. */
export interface ScopeIndexed {
  scopeIndex: number;
}

export interface HandleHit extends ScopeIndexed {
  type: 'handle';
  position: HandlePosition;
}

export type CornerPosition = Extract<HandlePosition, 'nw' | 'ne' | 'se' | 'sw'>;

export interface RotateHit extends ScopeIndexed {
  type: 'rotate';
  position: CornerPosition;
}

export interface EndpointHit extends ScopeIndexed {
  type: 'endpoint';
  index: 0 | 1;
}

export type SelectionHit = HandleHit | RotateHit | EndpointHit | null;

/** A resize control's screen geometry and its position on the selection box. */
export interface HandleHitInfo extends ScopeIndexed {
  position: HandlePosition;
  screenX: number;
  screenY: number;
  /** Side controls span the whole projected edge; corner controls stay points. */
  edge?: readonly [Point, Point];
}

/** A corner's screen position + its outward unit vector (away from box center). */
export interface OutwardCorner {
  pos: Point;
  outX: number;
  outY: number;
}

/** An {@link OutwardCorner} on a known scope's box. */
export interface CornerHitInfo extends OutwardCorner, ScopeIndexed {
  position: CornerPosition;
}

/**
 * The screen geometry needed to hit-test one selection's chrome, plus the
 * scopes it was measured from.
 *
 * The scopes ride along because the gesture needs the very ones the geometry
 * was built from: re-resolving them would be a second read of the graph at a
 * different instant, and `scopeIndex` would then point into an array that is
 * only probably the same one.
 */
export interface SelectionHitGeometry {
  /** Projected selection boundary, shared by the resize bands and move surface. */
  outline: readonly [Point, Point, Point, Point] | null;
  segment?: { points: readonly [Point, Point]; endpointsEnabled: boolean };
  handles: HandleHitInfo[];
  corners: CornerHitInfo[];
  scopes: readonly SelectionScopeBox[];
}

function rotateHitRadius(handleSize: number): number {
  return handleSize / 2 + SELECTION_ROTATE_ZONE;
}

/** A guaranteed physical target at the radial midpoint of a corner's rotate band. */
export function rotationControlScreenPoint(
  corner: OutwardCorner,
  handleSize: number = SELECTION_HANDLE_SIZE,
): Point {
  const radius =
    (SELECTION_RESIZE_HIT_RADIUS + rotateHitRadius(handleSize)) / 2;
  return {
    x: corner.pos.x + corner.outX * radius,
    y: corner.pos.y + corner.outY * radius,
  };
}

/** Screen distance to a resize control, shared by hit testing and press arbitration. */
export function resizeControlDistance(
  screenX: number,
  screenY: number,
  handle: HandleHitInfo,
): number {
  if (handle.edge) {
    const [start, end] = handle.edge;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const projection =
      lengthSquared === 0
        ? 0
        : ((screenX - start.x) * dx + (screenY - start.y) * dy) / lengthSquared;
    const t = Math.max(0, Math.min(1, projection));
    return Math.hypot(screenX - start.x - t * dx, screenY - start.y - t * dy);
  }
  const half = SELECTION_HANDLE_SIZE / 2;
  return Math.hypot(
    Math.max(0, Math.abs(screenX - handle.screenX) - half),
    Math.max(0, Math.abs(screenY - handle.screenY) - half),
  );
}

/** Inward resize radius, zero for the move surface, or null outside the quad. */
function interiorResizeRadius(
  point: Point,
  outline: readonly [Point, Point, Point, Point],
): number | null {
  // Scene-derived and summary-derived quads can differ by a few ulps after
  // affine decomposition. Bound roundoff using the whole quad, including the
  // long axis that contributed to a short edge's projected coordinates.
  let coordinateScale = Math.max(1, Math.abs(point.x), Math.abs(point.y));
  for (const corner of outline) {
    coordinateScale = Math.max(
      coordinateScale,
      Math.abs(corner.x),
      Math.abs(corner.y),
    );
  }
  let side = 0;
  let nearestEdge = Infinity;
  let thickness = Infinity;
  for (let i = 0; i < 4; i++) {
    const start = outline[i]!;
    const end = outline[(i + 1) % 4]!;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const cross = dx * (point.y - start.y) - dy * (point.x - start.x);
    // Equivalent affine projections can round to opposite sides of the edge.
    // Forgive floating-point error only at the exact boundary.
    const roundoff =
      16 * Number.EPSILON * coordinateScale * (Math.abs(dx) + Math.abs(dy));
    if (Math.abs(cross) <= roundoff) return null;
    const nextSide = Math.sign(cross);
    if (side !== 0 && side !== nextSide) return null;
    side = nextSide;
    const length = Math.hypot(dx, dy);
    nearestEdge = Math.min(nearestEdge, Math.abs(cross) / length);
    const opposite = outline[(i + 2) % 4]!;
    // Perpendicular spacing between opposite edges stays correct under rotation
    // and shear; an axis-aligned bounding box would overestimate thin objects.
    thickness = Math.min(
      thickness,
      Math.abs(dx * (opposite.y - start.y) - dy * (opposite.x - start.x)) /
        length,
    );
  }
  const inset = Math.min(
    SELECTION_RESIZE_INSET,
    Math.max(0, (thickness - SELECTION_MOVE_MIN_SIZE) / 2),
  );
  return nearestEdge <= inset ? inset : 0;
}

/**
 * Pick the resize handle or rotation arc under the screen point, or null. A
 * selection keeps a central move surface and may resize within a narrow inward
 * band. Outside it, a handle hit wins over the rotate arc. The
 * rotate arc is the band just OUTSIDE each corner, gated on the point lying in
 * the corner's outward cone (dot-product > 0.3) so the inner box stays free.
 */
export function hitTestHandles<
  T extends Pick<
    SelectionHitGeometry,
    'handles' | 'corners' | 'outline' | 'segment'
  >,
>(screenX: number, screenY: number, geometry: T): SelectionHit {
  if (geometry.segment?.endpointsEnabled) {
    const [start, end] = geometry.segment.points;
    const startDistance = Math.hypot(screenX - start.x, screenY - start.y);
    const endDistance = Math.hypot(screenX - end.x, screenY - end.y);
    if (Math.min(startDistance, endDistance) <= SELECTION_RESIZE_HIT_RADIUS)
      return {
        type: 'endpoint',
        index: startDistance <= endDistance ? 0 : 1,
        scopeIndex: 0,
      };
  }
  const inwardRadius = geometry.outline
    ? interiorResizeRadius({ x: screenX, y: screenY }, geometry.outline)
    : null;
  if (inwardRadius === 0) return null;
  const hitRadius = inwardRadius ?? SELECTION_RESIZE_HIT_RADIUS;

  // A corner owns its neighborhood only when it is the closest anchor.
  // Side midpoints keep short edges reachable between nearby corner controls.
  let closestHandle: HandleHitInfo | null = null;
  let closestHandleDistanceSquared = hitRadius * hitRadius;
  for (const handle of geometry.handles) {
    const dx = screenX - handle.screenX;
    const dy = screenY - handle.screenY;
    const distanceSquared = dx * dx + dy * dy;
    if (distanceSquared > closestHandleDistanceSquared) continue;
    // Corners retain priority only on an exact tie with a side control.
    if (
      closestHandle &&
      distanceSquared === closestHandleDistanceSquared &&
      handle.edge
    )
      continue;
    closestHandle = handle;
    closestHandleDistanceSquared = distanceSquared;
  }
  if (closestHandle && !closestHandle.edge) {
    return {
      type: 'handle',
      position: closestHandle.position,
      scopeIndex: closestHandle.scopeIndex,
    };
  }

  // Sides compete by distance to their full edge, never by their midpoint.
  // A nearby perpendicular midpoint must not steal a closer side.
  let closestEdge: HandleHitInfo | null = null;
  let closestDistance = hitRadius;
  for (const handle of geometry.handles) {
    if (!handle.edge) continue;
    const distance = resizeControlDistance(screenX, screenY, handle);
    if (distance <= closestDistance) {
      closestEdge = handle;
      closestDistance = distance;
    }
  }
  if (closestEdge) {
    return {
      type: 'handle',
      position: closestEdge.position,
      scopeIndex: closestEdge.scopeIndex,
    };
  }

  // Rotation is always outside the selected boundary.
  if (inwardRadius !== null) return null;
  const rotateRadius = rotateHitRadius(SELECTION_HANDLE_SIZE);
  for (const corner of geometry.corners) {
    const dx = screenX - corner.pos.x;
    const dy = screenY - corner.pos.y;
    const dist = dx * dx + dy * dy;
    if (dist > hitRadius * hitRadius && dist <= rotateRadius * rotateRadius) {
      const len = Math.sqrt(dist);
      const dotProduct = (dx / len) * corner.outX + (dy / len) * corner.outY;
      if (dotProduct > 0.3) {
        return {
          type: 'rotate',
          position: corner.position,
          scopeIndex: corner.scopeIndex,
        };
      }
    }
  }

  return null;
}

// ── Corner-radius handles ───────────────────────────────────────────────────
//
// The four inset circles dragged to round a rect's corners. The SCREEN positions
// depend on a per-corner inset offset (`max(radius, 16px-floor)`), so the offset
// formula is owned HERE — `cornerHandleScreenPositions` is the single source of
// truth consumed by `hitTestCornerHandles`. The render-core pass re-derives the same
// math in Rust from the pure world record (no shared code across the language
// boundary, but identical formula).

export type CornerIndex = 0 | 1 | 2 | 3;

export interface CornerRadiusHit {
  type: 'cornerRadius';
  cornerIndex: CornerIndex;
}

/** A corner handle's screen position + which corner it is (TL/TR/BR/BL = 0..3). */
export interface CornerHandleScreenInfo {
  cornerIndex: CornerIndex;
  screenX: number;
  screenY: number;
}

/**
 * The world box + effective radii needed to place the four corner handles.
 *
 * The box carries the complete rotation + shear projection transported by
 * `FlatCornerHandles`, so the hit target lands on the circle Rust draws.
 */
export interface CornerHandleGeometryInput {
  /** World top-left + size. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** World rotation in DEGREES (the engine's transform unit). */
  rotation: number;
  /** World skew in DEGREES (the engine's transform unit). */
  skew?: number;
  /**
   * Effective corner radii in VISUAL-corner order (TL/TR/BR/BL of the box on
   * screen). Callers that read straight from a node's stored `cornerRadius` must
   * first remap through `visualToStoredCorner` for a flipped node — a horizontal
   * flip mirrors WHICH stored index paints at each box corner WITHOUT moving the
   * box corners themselves, so the handle inset must use the radius that actually
   * paints there. See `flipCorner.ts`.
   */
  radii: readonly [number, number, number, number];
  viewport: ViewportState;
}

/** Inward diagonal directions per corner: TL, TR, BR, BL. */
const INWARD_DIRS: readonly [Point, Point, Point, Point] = [
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
];

/** Corner positions as fractions of (width, height): TL, TR, BR, BL. */
const CORNER_FRACS: readonly [Point, Point, Point, Point] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/** Minimum inset of a corner handle from its corner, in screen px. */
const MIN_HANDLE_OFFSET = 16;

/**
 * Compute the four corner-radius handles' SCREEN positions. The per-corner inset
 * is `offset = max(min(radius_i, min(w,h)/2), 16px-in-world)`; the inset point is
 * placed in the box's LOCAL space, carried into world by the canonical transform
 * matrix, then projected to screen. This is the single owner of the offset
 * formula — the renderer's draw + the hit-test below both call it, so they can
 * never drift.
 *
 * The box-to-world step is `transformAffine`, not a rotation written out here. A
 * hand-rolled `{cos, sin, -sin, cos}` agrees with the canonical converter on
 * every unsheared box and would silently disagree the day this input gains a
 * shear — the divergence nobody sees until a sheared node's handles are already
 * in the wrong place. There is one converter, so there is nothing to diverge.
 */
export function cornerHandleScreenPositions(
  input: CornerHandleGeometryInput,
): CornerHandleScreenInfo[] {
  const { x, y, width, height, rotation, skew, radii, viewport } = input;
  const boxToWorld = transformAffine({ x, y, width, height, rotation, skew });
  const maxRadius = Math.min(width, height) / 2;
  const worldFloor = screenDistanceToWorld(MIN_HANDLE_OFFSET, viewport);

  const handles: CornerHandleScreenInfo[] = [];
  for (let i = 0; i < 4; i++) {
    const r = Math.min(radii[i as CornerIndex], maxRadius);
    const offset = Math.max(r, worldFloor);
    const cornerFrac = CORNER_FRACS[i]!;
    const inwardDir = INWARD_DIRS[i]!;
    const world = mapAffinePoint(boxToWorld, {
      x: cornerFrac.x * width + inwardDir.x * offset,
      y: cornerFrac.y * height + inwardDir.y * offset,
    });
    handles.push({
      cornerIndex: i as CornerIndex,
      screenX: world.x * viewport.scale + viewport.x,
      screenY: world.y * viewport.scale + viewport.y,
    });
  }
  return handles;
}

/**
 * Pick the corner-radius handle under the screen point, or null. A hit is within
 * `CORNER_RADIUS_HANDLE_HIT` px of a handle's screen center. `handles` come from
 * `cornerHandleScreenPositions` (the renderer computes them each frame and hands
 * them in — this module stays pure).
 */
export function hitTestCornerHandles(
  screenX: number,
  screenY: number,
  handles: readonly CornerHandleScreenInfo[],
): CornerRadiusHit | null {
  for (const handle of handles) {
    const dx = screenX - handle.screenX;
    const dy = screenY - handle.screenY;
    if (
      dx * dx + dy * dy <=
      CORNER_RADIUS_HANDLE_HIT * CORNER_RADIUS_HANDLE_HIT
    ) {
      return { type: 'cornerRadius', cornerIndex: handle.cornerIndex };
    }
  }
  return null;
}

// ── Container labels ─────────────────────────────────────────────────────────
//
// Clicking a container's name label always selects that container, regardless of
// drill scope (the only way to select a top-level frame with children, whose
// body is label-only). The hit test runs against each label's ORIENTED SCREEN
// QUAD — the very quad `boxLabelBounds` derived from the placement render-core
// paints into, so what is clickable is what is drawn even when the frame is
// turned. The gesture layer can pick a label independently from painting. Pure:
// the caller hands in the per-label quads.

/**
 * One visible container label's oriented SCREEN quad + its node id.
 *
 * The quad is `BoxLabelBounds.quad`: the four corners of the rectangle the name
 * paints into, in the label's own frame. It is a quad rather than an anchor plus
 * a size because a label follows the edge it hangs off — on a turned frame the
 * painted rectangle is turned with it, and an upright box around the same text
 * would claim pixels the name never touches while missing pixels it does.
 *
 * The caller orders candidates front-to-back, for ties.
 */
export interface LabelHitInfo {
  nodeId: string;
  quad: readonly [Point, Point, Point, Point];
}

export interface LabelHit {
  readonly nodeId: string;
  readonly distancePx: number;
}

export interface ContainerLabelHitProvider {
  hitTestLabel(x: number, y: number): LabelHit | null;
  hitTestWorkingIndicator?(x: number, y: number): string | null;
}

/**
 * Pick the nearest painted label within its grab padding. A point inside the
 * actual quad has zero distance. For equal distances, the first label wins
 * because the caller supplies reverse paint order.
 */
export function hitTestLabel(
  screenX: number,
  screenY: number,
  labels: readonly LabelHitInfo[],
): LabelHit | null {
  const point: Point = { x: screenX, y: screenY };
  let nearest: LabelHit | null = null;
  for (const label of labels) {
    if (!labelQuadContains(label.quad, point, GRAB_HIT_PADDING)) continue;
    const distancePx = labelHitDistance(point, label.quad);
    if (distancePx === 0) return { nodeId: label.nodeId, distancePx };
    if (nearest === null || distancePx < nearest.distancePx)
      nearest = { nodeId: label.nodeId, distancePx };
  }
  return nearest;
}

/** Distance to the painted oriented label, excluding its grab allowance. */
function labelHitDistance(point: Point, quad: LabelHitInfo['quad']): number {
  if (labelQuadContains(quad, point, 0)) return 0;
  let nearest = Infinity;
  for (const [index, a] of quad.entries()) {
    const b = quad[(index + 1) % quad.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const fraction =
      lengthSq === 0
        ? 0
        : Math.max(
            0,
            Math.min(
              1,
              ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq,
            ),
          );
    nearest = Math.min(
      nearest,
      Math.hypot(point.x - a.x - fraction * dx, point.y - a.y - fraction * dy),
    );
  }
  return nearest;
}
