import {
  getRotatedCornersWorld,
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  pathEditVerticesWorld,
  worldToScreen,
  type Point,
  type ViewportState,
} from '../geometry';
import { hasComponent } from '../nodes';
import type { SceneGraphLike } from '../scene';
import type { AccessibleContextualControl, ContextualControlKind } from './types';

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
  const ownerName = node.name;
  const controls: AccessibleContextualControl[] = [];

  // Resize — 4 corners.
  for (let i = 0; i < CORNERS.length; i++) {
    const spec = CORNERS[i]!;
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:resize:${spec.slug}`,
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
        nodeId,
        `${nodeId}:resize:${edge.slug}`,
        'resize-handle',
        `${ownerName} — ${edge.label} resize handle`,
        midpoint(corners[edge.a]!, corners[edge.b]!),
        viewport,
        handleSize,
      ),
    );
  }

  // Rotation — one per corner (the renderer's rotation is off-corner zones, so we
  // anchor a discrete rotation control at each corner position).
  for (let i = 0; i < CORNERS.length; i++) {
    const spec = CORNERS[i]!;
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:rotation:${spec.slug}`,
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

/** Name for the vertex at `index` of an `count`-point polyline. */
function endpointName(ownerName: string, index: number, count: number): string {
  if (index === 0) return `${ownerName} — start point`;
  if (index === count - 1) return `${ownerName} — end point`;
  return `${ownerName} — point ${index + 1}`;
}

/**
 * The endpoints (and any intermediate vertices) of a selected connector — a
 * line or arrow, i.e. any node carrying a `points` component — as screen-space
 * controls. Points are node-local, so they map to world space through the node's
 * full world affine (matching how the shape's geometry is drawn). A node without
 * a `points` component, or an absent node, yields no controls.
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
 * The anchor vertices of a path node in path-edit mode, as screen-space controls
 * — one `button` per vertex. Vertex positions come from the SHARED
 * `pathEditVerticesWorld` mapper (the same helper the renderer's path-edit
 * overlay uses), driven here by the node's COMMITTED world transform
 * (`getWorldTransform` origin + rotation) and its transform-box size for the
 * rotation pivot. Only vertex ANCHORS are exposed; the bezier handle-in / -out
 * control points are a FUTURE slice. A node without a `path` component, or an
 * absent node, yields no controls.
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
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:vertex:${i}`,
        'path-vertex',
        `${ownerName} — vertex ${i + 1}`,
        vertices[i]!.anchor,
        viewport,
        handleSize,
      ),
    );
  }

  return controls;
}
