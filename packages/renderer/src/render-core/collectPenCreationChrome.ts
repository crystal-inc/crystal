/**
 * Walk an in-progress PEN-CREATION gesture into the chrome records the
 * engine-drawn chrome pass consumes (9b.12). This is the world-space sibling of
 * the live PixiJS `PenPreviewRenderer`, which drew the SAME decorations in screen
 * space onto a `Graphics`. Once the flip points render-core at the visible
 * painter (9e), the PixiJS `PenPreviewRenderer` no longer runs, so this collector
 * is how the pen's creation chrome reaches the screen.
 *
 * What it reproduces (the `PenPreviewRenderer` set):
 * - **Vertex squares** (every placed vertex, current + completed sub-paths) and
 *   the **last vertex's bezier control handles** → emitted as `pathVertices`
 *   (`FlatPathVertex`), the SAME records path-edit uses (identical screen-space
 *   shapes), so the render-core `draw_path_edit_vertices` pass draws them for free.
 * - **Rubber-band segment** (last placed vertex → live cursor) → a `penGuides`
 *   record with `isRubberBand`.
 * - **Vertex proximity hint** (a ring when the cursor is within `HINT_DIST`) and
 *   the **connect cross** (an amber × when within `CONNECT_DIST`) → a `penGuides`
 *   record with `isHint` (+ `isConnect`).
 *
 * COORDINATE MODEL: the handler stores vertices in LOCAL space relative to
 * `parentOffset` (the path node is created at the parent's origin and never
 * rotated while drawing), and `cursorWorld` is already world-space. So a vertex's
 * world point is simply `(v.x + parentOffset.x, v.y + parentOffset.y)` with NO
 * rotation — unlike `collectPathEditChrome`, which must fold in the committed
 * node's effective world affine. Handle offsets resolve to absolute world
 * endpoints the same way.
 */
import type { PathVertex } from '@repo/engine/nodes';
import { screenDistanceToWorld, type ViewportState } from '@repo/engine/geometry';
import {
  CONNECT_DIST,
  HINT_DIST,
  type PenPreviewState,
} from '../rendering/PenPreviewRenderer';
import type { FlatPathVertex, FlatPenGuide } from './encodeChrome';

export interface CollectPenCreationChromeInputs {
  /** The live pen-creation preview state, or null when no pen gesture is active. */
  pen: PenPreviewState | null;
  /** The current viewport — only needed for the hint/connect proximity radii. */
  viewport: ViewportState;
}

export interface CollectedPenCreationChrome {
  /** Vertex squares + last-vertex bezier handles (reuse the path-edit records). */
  pathVertices: FlatPathVertex[];
  /** Rubber-band segment + hint ring / connect cross. */
  penGuides: FlatPenGuide[];
}

const EMPTY: CollectedPenCreationChrome = { pathVertices: [], penGuides: [] };

/**
 * Build the pen-creation chrome records from the live interaction state, or empty
 * records when no pen gesture is in progress. Gating mirrors
 * `PenPreviewRenderer.draw`: nothing is emitted when `pen` is null.
 */
export function collectPenCreationChrome(
  inputs: CollectPenCreationChromeInputs,
): CollectedPenCreationChrome {
  const { pen, viewport } = inputs;
  if (!pen) return EMPTY;

  const { vertices, completedSubPaths, cursorWorld, parentOffset } = pen;

  // Local (parent-relative) → world: plain offset, no rotation (the path node is
  // created at the parent origin and not rotated while drawing).
  const toWorldX = (lx: number): number => lx + parentOffset.x;
  const toWorldY = (ly: number): number => ly + parentOffset.y;

  // Collect every placed vertex across completed sub-paths + the current one.
  const allVertices: PathVertex[] = [];
  for (const sp of completedSubPaths) allVertices.push(...sp.vertices);
  allVertices.push(...vertices);

  const pathVertices: FlatPathVertex[] = [];
  const penGuides: FlatPenGuide[] = [];

  // Vertex squares for ALL placed vertices (anchors only — handles are emitted
  // for the last vertex below, matching `PenPreviewRenderer`).
  for (const v of allVertices) {
    pathVertices.push({
      ax: toWorldX(v.x),
      ay: toWorldY(v.y),
      inX: 0,
      inY: 0,
      outX: 0,
      outY: 0,
      hasIn: false,
      hasOut: false,
    });
  }

  // The last current vertex carries the live bezier handles (dragged to curve).
  // `PenPreviewRenderer` overlays the handle stubs on top of that vertex's square
  // — we encode them on a SEPARATE record at the same anchor so the existing
  // path-vertex draw (square + handle stubs) reproduces it exactly.
  const lastVertex = vertices.length > 0 ? vertices[vertices.length - 1]! : null;
  if (lastVertex && lastVertex.handleOut) {
    pathVertices.push({
      ax: toWorldX(lastVertex.x),
      ay: toWorldY(lastVertex.y),
      inX: lastVertex.handleIn ? toWorldX(lastVertex.x + lastVertex.handleIn.x) : 0,
      inY: lastVertex.handleIn ? toWorldY(lastVertex.y + lastVertex.handleIn.y) : 0,
      outX: toWorldX(lastVertex.x + lastVertex.handleOut.x),
      outY: toWorldY(lastVertex.y + lastVertex.handleOut.y),
      hasIn: lastVertex.handleIn !== null,
      hasOut: true,
    });
  }

  // Rubber-band: last current vertex → live cursor.
  if (cursorWorld && lastVertex) {
    penGuides.push({
      x1: toWorldX(lastVertex.x),
      y1: toWorldY(lastVertex.y),
      x2: cursorWorld.x,
      y2: cursorWorld.y,
      isRubberBand: true,
      isHint: false,
      isConnect: false,
    });
  }

  // Vertex proximity hint (ring) + connect cross (×), mirroring `PenPreviewRenderer`:
  // the first vertex within `HINT_DIST` of the cursor gets a ring; if also within
  // `CONNECT_DIST`, a connect cross. Distances compared in WORLD units (screen
  // thresholds converted via the viewport), cursor in the SAME local frame.
  if (cursorWorld && allVertices.length > 0) {
    const cursorLocalX = cursorWorld.x - parentOffset.x;
    const cursorLocalY = cursorWorld.y - parentOffset.y;
    const hintDist = screenDistanceToWorld(HINT_DIST, viewport);
    const connectDist = screenDistanceToWorld(CONNECT_DIST, viewport);
    for (const v of allVertices) {
      const dist = Math.hypot(cursorLocalX - v.x, cursorLocalY - v.y);
      if (dist < hintDist) {
        penGuides.push({
          x1: toWorldX(v.x),
          y1: toWorldY(v.y),
          // Hint/connect affordances are point-anchored at (x1,y1); the ring +
          // cross sizes are constant SCREEN px applied render-side (like every
          // other chrome size), so x2/y2 are unused for this record.
          x2: 0,
          y2: 0,
          isRubberBand: false,
          isHint: true,
          isConnect: dist < connectDist,
        });
        break;
      }
    }
  }

  return { pathVertices, penGuides };
}
