/**
 * Screen-space hit-testing for selection chrome — the resize handles and the
 * off-corner rotation hot-zones. The gesture layer can pick a handle or rotation
 * gesture independently from the render pass that painted the chrome.
 *
 * All coordinates are screen-space px. The geometry (handle screen points +
 * corner outward vectors) is produced by the selection renderer each frame and
 * handed in — this module is pure, no engine/renderer state.
 */
import type { Point, HandlePosition, ViewportState } from '@repo/engine/geometry';
import { mapAffinePoint, screenDistanceToWorld, transformAffine } from '@repo/engine/geometry';
import { GRAB_HIT_PADDING, CORNER_RADIUS_HANDLE_HIT, SELECTION_HANDLE_SIZE, SELECTION_ROTATE_ZONE } from '../../config';
import type { SelectionScopeBox } from '../../rendering/helpers/selectionScopeBoxes';

/**
 * Which SCOPE's box a hit belongs to — an index into the geometry's `scopes`.
 *
 * A selection draws one box per scope, so "which handle" is only half the
 * question: a rotation turns each scope about ITS OWN centre, and the drag angle
 * has to be measured about the box whose control the user actually grabbed.
 */
export interface ScopeIndexed {
  scopeIndex: number;
}

export interface HandleHit extends ScopeIndexed {
  type: 'handle';
  position: HandlePosition;
}

export interface RotateHit extends ScopeIndexed {
  type: 'rotate';
}

export type SelectionHit = HandleHit | RotateHit | null;

/** A handle's screen position + which resize handle it is, on which box. */
export interface HandleHitInfo extends ScopeIndexed {
  position: HandlePosition;
  screenX: number;
  screenY: number;
}

/** A corner's screen position + its outward unit vector (away from box center). */
export interface OutwardCorner {
  pos: Point;
  outX: number;
  outY: number;
}

/** An {@link OutwardCorner} on a known scope's box. */
export interface CornerHitInfo extends OutwardCorner, ScopeIndexed {}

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
  handles: HandleHitInfo[];
  corners: CornerHitInfo[];
  scopes: readonly SelectionScopeBox[];
}

function resizeHitRadius(handleSize: number): number {
  return handleSize / 2 + 2;
}

function rotateHitRadius(handleSize: number): number {
  return handleSize / 2 + SELECTION_ROTATE_ZONE;
}

/** A guaranteed physical target at the radial midpoint of a corner's rotate band. */
export function rotationControlScreenPoint(corner: OutwardCorner, handleSize: number = SELECTION_HANDLE_SIZE): Point {
  const radius = (resizeHitRadius(handleSize) + rotateHitRadius(handleSize)) / 2;
  return {
    x: corner.pos.x + corner.outX * radius,
    y: corner.pos.y + corner.outY * radius,
  };
}

/**
 * Pick the resize handle or rotation arc under the screen point, or null. A
 * handle hit always wins over the rotate arc (handles sit inside the arc). The
 * rotate arc is the band just OUTSIDE each corner, gated on the point lying in
 * the corner's outward cone (dot-product > 0.3) so the inner box stays free.
 */
export function hitTestHandles(screenX: number, screenY: number, geometry: SelectionHitGeometry): SelectionHit {
  const hitRadius = resizeHitRadius(SELECTION_HANDLE_SIZE);

  for (const handle of geometry.handles) {
    const dx = screenX - handle.screenX;
    const dy = screenY - handle.screenY;
    if (dx * dx + dy * dy <= hitRadius * hitRadius) {
      return { type: 'handle', position: handle.position, scopeIndex: handle.scopeIndex };
    }
  }

  const rotateRadius = rotateHitRadius(SELECTION_HANDLE_SIZE);
  for (const corner of geometry.corners) {
    const dx = screenX - corner.pos.x;
    const dy = screenY - corner.pos.y;
    const dist = dx * dx + dy * dy;
    if (dist > hitRadius * hitRadius && dist <= rotateRadius * rotateRadius) {
      const len = Math.sqrt(dist);
      const dotProduct = (dx / len) * corner.outX + (dy / len) * corner.outY;
      if (dotProduct > 0.3) {
        return { type: 'rotate', scopeIndex: corner.scopeIndex };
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
 * The box carries a rotation and NO shear, deliberately. `FlatCornerHandles` —
 * the chrome wire record this geometry has to land on top of — carries
 * `rotation` alone, so the drawn handle sits on the node's rotation-only box
 * however sheared the node is. Grabbing is measured against the SAME box, and
 * the two stay in lockstep. Adding shear here alone would move the target off
 * the circle the user can see, which is a worse failure than the one it fixes;
 * the wire field, the Rust pass and this input have to gain it together.
 */
export interface CornerHandleGeometryInput {
  /** World top-left + size. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** World rotation in DEGREES (the engine's transform unit). */
  rotation: number;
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
export function cornerHandleScreenPositions(input: CornerHandleGeometryInput): CornerHandleScreenInfo[] {
  const { x, y, width, height, rotation, radii, viewport } = input;
  const boxToWorld = transformAffine({ x, y, width, height, rotation });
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
    if (dx * dx + dy * dy <= CORNER_RADIUS_HANDLE_HIT * CORNER_RADIUS_HANDLE_HIT) {
      return { type: 'cornerRadius', cornerIndex: handle.cornerIndex };
    }
  }
  return null;
}

// ── Container labels ─────────────────────────────────────────────────────────
//
// Clicking a container's name label always selects that container, regardless of
// drill scope (the only way to select a top-level frame or any section, whose
// bodies are label-only). The hit test runs against the labels' SCREEN rects —
// the same anchor + measured extent the label layout produced. The gesture layer
// can pick a label independently from painting. Pure: the caller hands in the
// per-label screen rects.

/**
 * One visible container label's SCREEN-space rect + its node id. `anchorX` /
 * `anchorY` is the label's bottom-left (the text anchor); `width` / `height` the
 * measured text extent. Ordered front-to-back is the caller's concern; the hit
 * test walks the list as given and returns the FIRST containing rect.
 */
export interface LabelHitInfo {
  nodeId: string;
  /** Bottom-left screen anchor of the label text. */
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
}

/**
 * Pick the container label under the screen point, returning its node id, or
 * null. The label's rect is `[anchorX, anchorX + width] × [anchorY - height,
 * anchorY]` (anchor is the bottom-left, matching the renderer's `anchor.set(0,
 * 1)`), inflated on every side by `GRAB_HIT_PADDING` (the shared grab padding) so pointing at
 * the name is a touch more forgiving than a pixel-exact glyph box. Walks `labels`
 * in order and returns the first hit — the caller orders them front-to-back
 * (reverse paint order) so the topmost label wins.
 */
export function hitTestLabel(screenX: number, screenY: number, labels: readonly LabelHitInfo[]): string | null {
  const pad = GRAB_HIT_PADDING;
  for (const label of labels) {
    const left = label.anchorX - pad;
    const top = label.anchorY - label.height - pad;
    const right = label.anchorX + label.width + pad;
    const bottom = label.anchorY + pad;
    if (screenX >= left && screenX <= right && screenY >= top && screenY <= bottom) {
      return label.nodeId;
    }
  }
  return null;
}
