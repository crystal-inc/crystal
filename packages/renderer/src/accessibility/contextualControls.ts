import {
  computeCombinedBounds,
  getRotatedCornersWorld,
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  pathEditVerticesWorld,
  screenDistanceToWorld,
  visualToStoredCorner,
  worldToScreen,
  type Point,
  type ViewportState,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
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
}

/** Order matches `getRotatedCornersWorld`: top-left, top-right, bottom-right, bottom-left. */
const CORNERS: readonly CornerSpec[] = [
  { slug: 'top-left', label: 'top left', sx: -1, sy: -1 },
  { slug: 'top-right', label: 'top right', sx: 1, sy: -1 },
  { slug: 'bottom-right', label: 'bottom right', sx: 1, sy: 1 },
  { slug: 'bottom-left', label: 'bottom left', sx: -1, sy: 1 },
];

interface EdgeSpec {
  readonly slug: string;
  readonly label: string;
  /** Indices into the corner array whose midpoint is the edge handle position. */
  readonly a: number;
  readonly b: number;
}

const EDGES: readonly EdgeSpec[] = [
  { slug: 'top', label: 'top', a: 0, b: 1 },
  { slug: 'right', label: 'right', a: 1, b: 2 },
  { slug: 'bottom', label: 'bottom', a: 2, b: 3 },
  { slug: 'left', label: 'left', a: 3, b: 0 },
];

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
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
  const screen = worldToScreen(worldPoint, viewport);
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

/**
 * Emit the 8 resize handles (4 corners + 4 edge midpoints) and 4 rotation
 * affordances (one per corner) for a box given its 4 world corners in
 * `[top-left, top-right, bottom-right, bottom-left]` order (the
 * `getRotatedCornersWorld` order). `ownerId` prefixes the deterministic keys and
 * identifies the control's owner; `ownerName` prefixes the accessible names.
 * Shared by the per-node projection and the combined multi-selection projection
 * so the two can never drift.
 */
function emitBoxHandleControls(
  ownerId: string,
  ownerName: string,
  corners: readonly Point[],
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const controls: AccessibleContextualControl[] = [];

  // Resize — 4 corners.
  for (let i = 0; i < CORNERS.length; i++) {
    const spec = CORNERS[i]!;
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

  // Resize — 4 edge midpoints.
  for (const edge of EDGES) {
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

  // Rotation — one per corner (the renderer's rotation is off-corner zones, so we
  // anchor a discrete rotation control at each corner position). This intentionally
  // shares each corner's screen point with the resize handle there; the two carry
  // distinct name/role/kind, so consumers target them by name, never by hit-point.
  for (let i = 0; i < CORNERS.length; i++) {
    const spec = CORNERS[i]!;
    controls.push(
      centeredControl(
        ownerId,
        `${ownerId}:rotation:${spec.slug}`,
        'rotation-handle',
        `${ownerName} — ${spec.label} rotation`,
        corners[i]!,
        viewport,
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
  const corners = getRotatedCornersWorld(world.x, world.y, width, height, world.rotation);
  return emitBoxHandleControls(nodeId, node.name, corners, viewport, handleSize);
}

/**
 * The 8 resize + 4 rotation handles of a MULTI-node selection's combined
 * bounding box. The renderer draws handles on the union AABB (not per-node) once
 * more than one node is selected; this mirrors that with a single handle set
 * owned by the synthetic {@link COMBINED_SELECTION_OWNER_ID}.
 *
 * `computeCombinedBounds` returns an AXIS-ALIGNED world box, so its corners are
 * the four box corners (no rotation) — the same union the renderer's
 * `buildSelectionHitGeometry` multi-selection branch uses. An empty / non-finite
 * / zero-area union yields no controls.
 */
export function projectCombinedSelectionHandleControls(
  graph: SceneGraphLike,
  selectedIds: Set<string>,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const bounds = computeCombinedBounds(graph, selectedIds);
  if (
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    bounds.width === 0 ||
    bounds.height === 0
  ) {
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
  return emitBoxHandleControls(
    COMBINED_SELECTION_OWNER_ID,
    COMBINED_SELECTION_OWNER_NAME,
    corners,
    viewport,
    handleSize,
  );
}

/** Minimum screen-px inset of the corner-radius handle from its box corner.
 *  Mirrors the renderer's `MIN_HANDLE_OFFSET` in `chromeHitTest.ts` (the pure
 *  cross-language twin of `cornerHandleScreenPositions`), so the accessible box
 *  sits on the drawn handle. */
const MIN_CORNER_RADIUS_HANDLE_OFFSET_PX = 16;

/**
 * The single PRIMARY corner-radius handle of a selected node — the inset circle
 * dragged to round the node's corners. Emitted only when the node carries a
 * `cornerRadius` component (the "type supports it" check — the factory attaches
 * the component per-type, so `hasComponent` IS the type gate; no `node.type`
 * branch). Degenerate (zero-area) or absent nodes yield nothing.
 *
 * Only the top-left (visual) corner handle is exposed for now; the other three
 * per-corner handles (Alt-drag) are a FUTURE slice. The world anchor mirrors the
 * renderer's `cornerHandleScreenPositions`: inset from the corner along the
 * inward diagonal by `max(effectiveRadius, 16px-in-world)`, rotated about the
 * node's world center. A horizontally-flipped node reads the radius that
 * actually paints at the visual top-left corner via `visualToStoredCorner`.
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

  const stored = node.components.cornerRadius.cornerRadius;
  const flipHorizontal = node.components.transform.flipHorizontal ?? false;
  // Radius painted at the VISUAL top-left corner (index 0), flip-aware.
  const radiusTL = Array.isArray(stored)
    ? stored[visualToStoredCorner(0, flipHorizontal)]
    : stored;

  const maxRadius = Math.min(width, height) / 2;
  const r = Math.min(radiusTL, maxRadius);
  const worldFloor = screenDistanceToWorld(MIN_CORNER_RADIUS_HANDLE_OFFSET_PX, viewport);
  const offset = Math.max(r, worldFloor);

  // Top-left corner: frac (0,0), inward diagonal (+1, +1). Inset in local space,
  // then rotate about the node's world center.
  const world = getWorldTransform(graph, nodeId);
  const localX = -width / 2 + offset;
  const localY = -height / 2 + offset;
  const rad = (world.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = world.x + width / 2;
  const cy = world.y + height / 2;
  const worldPoint: Point = {
    x: cx + localX * cos - localY * sin,
    y: cy + localX * sin + localY * cos,
  };

  return [
    centeredControl(
      nodeId,
      `${nodeId}:corner-radius`,
      'corner-radius-handle',
      `${node.name} — corner radius handle`,
      worldPoint,
      viewport,
      handleSize,
    ),
  ];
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
 * render-core draws the line / arrow BODY geometry with (exactly as it draws the
 * node box), NOT the additive `getWorldTransform` that positions the editor
 * CHROME (selection / corner handles). There is no dedicated endpoint-drag
 * gesture yet, so these controls are LOCATORS for the drawn endpoints. A node
 * without a `points` component, or an absent node, yields no controls.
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
