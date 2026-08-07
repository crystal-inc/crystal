import {
  computeCombinedBounds,
  getRotatedCornersWorld,
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  pathEditVerticesWorld,
  worldToScreen,
  type Point,
  type ViewportState,
} from '@repo/engine/geometry';
import { cornersToTuple, expandCornerValue } from '@repo/shared';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { CORNER_RADIUS_MIN_SIZE } from '../config';
import { cornerHandleScreenPositions, rotationControlScreenPoint } from '../interactions/helpers/chromeHitTest';
import { toVisualCornerOrder } from '../interactions/helpers/selectionHitGeometry';
import { ALL_HANDLES_MASK, HANDLE_BIT, handleMaskForNode } from '../rendering/helpers/selectionGeometry';
import type { AccessibleContextualControl, ContextualControlKind } from './types';

/**
 * Synthetic owner id for the combined-bounds handles of a MULTI-node selection.
 * A multi-selection has no single scene node to own the resize/rotation box, so
 * its handles are attributed to this stable, reserved id (keys become
 * `selection:resize:…`, names `Selection — …`). Distinct from any node id.
 */
export const COMBINED_SELECTION_OWNER_ID = 'selection';
/** Human-facing owner label paired with {@link COMBINED_SELECTION_OWNER_ID}. */
const COMBINED_SELECTION_OWNER_NAME = 'Selection';

interface CornerSpec {
  readonly slug: string;
  readonly label: string;
  /** Corner offsets from the box center, as multipliers of half-width / half-height. */
  readonly sx: -1 | 1;
  readonly sy: -1 | 1;
  /** Handle-mask bit (from `HANDLE_BIT`) — the resize handle is emitted only when set. */
  readonly bit: number;
}

/** Order matches `getRotatedCornersWorld`: top-left, top-right, bottom-right, bottom-left. */
const CORNERS: readonly CornerSpec[] = [
  { slug: 'top-left', label: 'top left', sx: -1, sy: -1, bit: HANDLE_BIT.nw },
  { slug: 'top-right', label: 'top right', sx: 1, sy: -1, bit: HANDLE_BIT.ne },
  {
    slug: 'bottom-right',
    label: 'bottom right',
    sx: 1,
    sy: 1,
    bit: HANDLE_BIT.se,
  },
  {
    slug: 'bottom-left',
    label: 'bottom left',
    sx: -1,
    sy: 1,
    bit: HANDLE_BIT.sw,
  },
];

interface EdgeSpec {
  readonly slug: string;
  readonly label: string;
  /** Indices into the corner array whose midpoint is the edge handle position. */
  readonly a: number;
  readonly b: number;
  /** Handle-mask bit (from `HANDLE_BIT`) — the resize handle is emitted only when set. */
  readonly bit: number;
}

const EDGES: readonly EdgeSpec[] = [
  { slug: 'top', label: 'top', a: 0, b: 1, bit: HANDLE_BIT.n },
  { slug: 'right', label: 'right', a: 1, b: 2, bit: HANDLE_BIT.e },
  { slug: 'bottom', label: 'bottom', a: 2, b: 3, bit: HANDLE_BIT.s },
  { slug: 'left', label: 'left', a: 3, b: 0, bit: HANDLE_BIT.w },
];

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** A `size`×`size` box centered on a SCREEN point. */
function centeredControlScreen(
  ownerId: string,
  key: string,
  kind: ContextualControlKind,
  name: string,
  screen: Point,
  size: number,
): AccessibleContextualControl {
  return {
    ownerId,
    key,
    kind,
    name,
    role: 'button',
    screenBounds: {
      x: screen.x - size / 2,
      y: screen.y - size / 2,
      width: size,
      height: size,
    },
  };
}

/** A `size`×`size` box centered on `worldPoint` projected through the viewport. */
function centeredControl(
  ownerId: string,
  key: string,
  kind: ContextualControlKind,
  name: string,
  worldPoint: Point,
  viewport: ViewportState,
  size: number,
): AccessibleContextualControl {
  return centeredControlScreen(ownerId, key, kind, name, worldToScreen(worldPoint, viewport), size);
}

/**
 * Emit the resize handles (up to 4 corners + 4 edge midpoints) and 4 rotation
 * affordances (one per corner) for a box given its 4 world corners in
 * `[top-left, top-right, bottom-right, bottom-left]` order (the
 * `getRotatedCornersWorld` order). `ownerId` prefixes the deterministic keys and
 * identifies the control's owner; `ownerName` prefixes the accessible names.
 * Shared by the per-node projection and the combined multi-selection projection
 * so the two can never drift.
 *
 * `handleMask` gates the RESIZE handles per bit (from `HANDLE_BIT`), so the mirror
 * reports exactly the handles render-core's `draw_handles` paints — a text node's
 * masked corners/edges are omitted here just as they are on the canvas. The
 * per-node caller passes `handleMaskForNode(node)`; the multi-selection caller
 * passes `ALL_HANDLES_MASK`, matching `collectSelectionChrome`.
 */
function emitBoxHandleControls(
  ownerId: string,
  ownerName: string,
  corners: readonly Point[],
  viewport: ViewportState,
  handleSize: number,
  handleMask: number,
): AccessibleContextualControl[] {
  const controls: AccessibleContextualControl[] = [];

  // Resize — 4 corners, each emitted only when its handle-mask bit is set.
  for (let i = 0; i < CORNERS.length; i++) {
    const spec = CORNERS[i]!;
    if ((handleMask & spec.bit) === 0) continue;
    controls.push(
      centeredControl(
        ownerId,
        `${ownerId}:resize:${spec.slug}`,
        'resize-handle',
        `${ownerName} — ${spec.label} resize handle`,
        corners[i]!,
        viewport,
        handleSize,
      ),
    );
  }

  // Resize — 4 edge midpoints, same per-bit gating.
  for (const edge of EDGES) {
    if ((handleMask & edge.bit) === 0) continue;
    controls.push(
      centeredControl(
        ownerId,
        `${ownerId}:resize:${edge.slug}`,
        'resize-handle',
        `${ownerName} — ${edge.label} resize handle`,
        midpoint(corners[edge.a]!, corners[edge.b]!),
        viewport,
        handleSize,
      ),
    );
  }

  // Rotation — one per corner. These are affordance LOCATORS for the real rotation
  // gesture zone at each corner: render-core draws NO rotation glyph (like connector
  // endpoints), so they are emitted UNCONDITIONALLY, independent of `handleMask`.
  // Do NOT gate them — masking would hide a reachable rotation affordance that the
  // canvas still accepts. Their AX centers sit at the radial midpoint of the real
  // off-corner rotate band, distinct from the resize handles at the corners.
  const screenCorners = corners.map((corner) => worldToScreen(corner, viewport));
  const center = midpoint(screenCorners[0]!, screenCorners[2]!);
  for (let i = 0; i < CORNERS.length; i++) {
    const spec = CORNERS[i]!;
    const corner = screenCorners[i]!;
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const length = Math.hypot(dx, dy) || 1;
    controls.push(
      centeredControlScreen(
        ownerId,
        `${ownerId}:rotation:${spec.slug}`,
        'rotation-handle',
        `${ownerName} — ${spec.label} rotation`,
        rotationControlScreenPoint({ pos: corner, outX: dx / length, outY: dy / length }, handleSize),
        handleSize,
      ),
    );
  }

  return controls;
}

/**
 * The 8 resize handles (4 rotated corners + 4 edge midpoints) and 4 rotation
 * affordances (one per corner) of a selected node, as screen-space controls.
 *
 * Corners follow the renderer's selection-box model: the node's accumulated
 * world transform (`getWorldTransform`) drives `getRotatedCornersWorld`, so the
 * projection matches the drawn handles. Degenerate (zero-area) or absent nodes
 * yield no controls (matching the renderer, which draws no handles for them).
 */
export function projectSelectionHandleControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node) return [];
  const { width, height } = node.components.transform;
  if (width === 0 || height === 0) return [];

  const world = getWorldTransform(graph, nodeId);
  const corners = getRotatedCornersWorld(
    world.x,
    world.y,
    width,
    height,
    world.rotation,
    world.skew,
  );
  // The handle SET is faithful to render-core — `handleMaskForNode` is the same
  // helper the chrome path calls. The handle POSITIONS are not, for a SHEARED
  // node: the corners above are projected through `world.skew`, so this mirror
  // reports a parallelogram, while the wire that actually paints them cannot
  // express a shear at all. `FlatChromeBox` (`render-core/chrome/encodeChrome.ts`)
  // is `{x, y, w, h, rotation}`, so all three `bbox` literals in
  // `collectSelectionChrome` (drop target, single selection, per-node outline)
  // send rotation only and render-core draws a rotated RECTANGLE around a
  // parallelogram. THE MIRROR IS THE CORRECT SIDE and the canvas the stale one —
  // which is the dangerous direction, because the mirror is the oracle the E2E
  // suite reads: an E2E can certify handle positions the canvas never draws.
  // Closing it is a tracked follow-up, deliberately not done here: it means adding
  // skew to that wire (`encodeChrome.ts` + `collectSelectionChrome.ts`) and to its
  // Rust decoder in `render-core/src/scene/chrome_state/`, then teaching
  // `render/chrome/` to draw the sheared box.
  return emitBoxHandleControls(nodeId, node.name, corners, viewport, handleSize, handleMaskForNode(node));
}

/**
 * The 8 resize + 4 rotation handles of a MULTI-node selection's combined
 * bounding box. The renderer draws handles on the union AABB (not per-node) once
 * more than one node is selected; this mirrors that with a single handle set
 * owned by the synthetic {@link COMBINED_SELECTION_OWNER_ID}.
 *
 * `computeCombinedBounds` returns an AXIS-ALIGNED world box, so its corners are
 * the four box corners (no rotation) — the same union the renderer's
 * `buildSelectionHitGeometry` multi-selection branch uses. Only an empty /
 * non-finite union (no finite origin) yields no controls; a FINITE zero-area
 * union (e.g. two vertical lines at the same x → `{x, y, 0, h}`) still emits the
 * full handle set, matching `collectSelectionChrome`, which guards finite-origin
 * ONLY (`Number.isFinite(bounds.x) && Number.isFinite(bounds.y)`).
 */
export function projectCombinedSelectionHandleControls(
  graph: SceneGraphLike,
  selectedIds: Set<string>,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const bounds = computeCombinedBounds(graph, selectedIds);
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) {
    return [];
  }

  // Axis-aligned box corners in [top-left, top-right, bottom-right, bottom-left]
  // order, matching `getRotatedCornersWorld` with rotation 0.
  const corners: Point[] = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ];
  // The combined multi-selection box shows all 8 handles (matches
  // `collectSelectionChrome`'s `ALL_HANDLES_MASK`).
  return emitBoxHandleControls(
    COMBINED_SELECTION_OWNER_ID,
    COMBINED_SELECTION_OWNER_NAME,
    corners,
    viewport,
    handleSize,
    ALL_HANDLES_MASK,
  );
}

/**
 * The FOUR corner-radius handles of a selected node — the inset circles dragged
 * to round each corner. Faithful to render-core's `collectCornerHandlesChrome`
 * gating: emitted only when the node carries a `cornerRadius` component (the
 * "type supports it" check — the factory attaches the component per-type, so
 * `hasComponent` IS the type gate; no `node.type` branch) AND the node's
 * ON-SCREEN size is at least `CORNER_RADIUS_MIN_SIZE` on BOTH axes
 * (`width * scale`, `height * scale`). Degenerate (zero-area) or absent nodes,
 * and nodes below that on-screen size, yield nothing — matching the canvas,
 * which draws no corner handles for them.
 *
 * All four visual corners are exposed, matching render-core: `draw_corner_handles`
 * paints one handle per corner (`for i in 0..4`), and `CornerRadiusInteraction`
 * independently hit-tests + drags each corner (`hit.cornerIndex`), so every corner
 * is a reachable affordance the mirror must expose. Each handle's POSITION comes
 * from the SHARED `cornerHandleScreenPositions` — the single owner of the inset
 * formula that render-core's chrome pass and the gesture hit-test also consume — so
 * the accessible boxes sit exactly on the drawn handles and can never drift. The
 * controls are emitted in visual-corner order (top-left, top-right, bottom-right,
 * bottom-left — the same order `cornerHandleScreenPositions` returns and `CORNERS`
 * enumerates). Radii are remapped to VISUAL-corner order (`toVisualCornerOrder`) so
 * a horizontally-flipped node reads the radius that actually paints at each corner.
 *
 * The collector's `transformActive` clause is intentionally NOT mirrored: the a11y
 * layer is not presence/gesture-aware yet (a settled-state mirror), so it does not
 * suppress the handles mid-gesture.
 */
export function projectCornerRadiusControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'cornerRadius')) return [];
  const { width, height } = node.components.transform;
  if (width === 0 || height === 0) return [];

  // On-screen size gate — mirrors `collectCornerHandlesChrome` exactly.
  const scale = viewport.scale;
  if (width * scale < CORNER_RADIUS_MIN_SIZE || height * scale < CORNER_RADIUS_MIN_SIZE) {
    return [];
  }

  const stored = cornersToTuple(
    expandCornerValue(node.components.cornerRadius.cornerRadius),
  );
  // Visual-corner order: a flipped node reads the radius painted at each box corner.
  const radii = toVisualCornerOrder(stored, node.components.transform.flipHorizontal ?? false);

  const world = getWorldTransform(graph, nodeId);
  // All four handles' screen positions in visual-corner order (TL, TR, BR, BL) —
  // the same order `CORNERS` enumerates. Reusing the shared formula keeps every
  // accessible box locked onto its drawn handle.
  const positions = cornerHandleScreenPositions({
    x: world.x,
    y: world.y,
    width,
    height,
    rotation: world.rotation,
    radii,
    viewport,
  });

  // One control per visual corner — same slug/label vocabulary as the resize
  // corners (`CORNERS`), so the accessible names read consistently.
  return CORNERS.map((spec, i) => {
    const pos = positions[i]!;
    return centeredControlScreen(
      nodeId,
      `${nodeId}:corner-radius:${spec.slug}`,
      'corner-radius-handle',
      `${node.name} — ${spec.label} corner radius handle`,
      { x: pos.screenX, y: pos.screenY },
      handleSize,
    );
  });
}

/** Name for the vertex at `index` of an `count`-point polyline. */
function endpointName(ownerName: string, index: number, count: number): string {
  if (index === 0) return `${ownerName} — start point`;
  if (index === count - 1) return `${ownerName} — end point`;
  return `${ownerName} — point ${index + 1}`;
}

/**
 * The endpoints (and any intermediate vertices) of a selected connector — a line
 * or arrow, i.e. any node carrying a `points` component — as screen-space
 * controls. Points are node-local, so they map to world space through the node's
 * full COMPOSED world affine (`nodeWorldAffine`) — the same composed transform
 * render-core draws the line / arrow BODY geometry with, exactly as it draws the
 * node box. `getWorldTransform` composes that same chain, so the chrome this
 * positions and the body render-core paints now agree under a rotated ancestor;
 * the affine is used directly here only because a point set has no box to
 * decompose onto. There is no dedicated endpoint-drag gesture yet, so these
 * controls are LOCATORS for the drawn endpoints. A node without a `points`
 * component, or an absent node, yields no controls.
 */
export function projectConnectorEndpointControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'points')) return [];
  const points = node.components.points.points;
  if (points.length === 0) return [];

  const matrix = nodeWorldAffine(graph, nodeId);
  const ownerName = node.name;
  const controls: AccessibleContextualControl[] = [];

  for (let i = 0; i < points.length; i++) {
    const [localX, localY] = points[i]!;
    const world = mapAffinePoint(matrix, { x: localX, y: localY });
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:point:${i}`,
        'connector-endpoint',
        endpointName(ownerName, i, points.length),
        world,
        viewport,
        handleSize,
      ),
    );
  }

  return controls;
}

/**
 * The anchor vertices — and their present bezier handle-in / handle-out control
 * points — of a path node in path-edit mode, as screen-space controls (one
 * `button` each). Positions come from the SHARED `pathEditVerticesWorld` mapper
 * (the same helper the renderer's path-edit overlay uses), driven here by the
 * node's COMMITTED world transform (`getWorldTransform` origin + rotation) and
 * its transform-box size for the rotation pivot — `pathEditVerticesWorld`
 * resolves each handle offset to an ABSOLUTE world endpoint.
 *
 * Per vertex the anchor is always emitted; a `path-handle` control is emitted for
 * each of `handleIn` / `handleOut` only when present (a straight vertex has
 * neither, so it contributes only its anchor). A node without a `path`
 * component, or an absent node, yields no controls.
 */
export function projectPathVertexControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'path')) return [];

  const world = getWorldTransform(graph, nodeId);
  const { width, height } = node.components.transform;
  const vertices = pathEditVerticesWorld(node.components.path, {
    originX: world.x,
    originY: world.y,
    rotationDeg: world.rotation,
    width,
    height,
  });

  const ownerName = node.name;
  const controls: AccessibleContextualControl[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const vertex = vertices[i]!;
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:vertex:${i}`,
        'path-vertex',
        `${ownerName} — vertex ${i + 1}`,
        vertex.anchor,
        viewport,
        handleSize,
      ),
    );
    if (vertex.handleIn) {
      controls.push(
        centeredControl(
          nodeId,
          `${nodeId}:vertex:${i}:handle-in`,
          'path-handle',
          `${ownerName} — vertex ${i + 1} handle in`,
          vertex.handleIn,
          viewport,
          handleSize,
        ),
      );
    }
    if (vertex.handleOut) {
      controls.push(
        centeredControl(
          nodeId,
          `${nodeId}:vertex:${i}:handle-out`,
          'path-handle',
          `${ownerName} — vertex ${i + 1} handle out`,
          vertex.handleOut,
          viewport,
          handleSize,
        ),
      );
    }
  }

  return controls;
}
