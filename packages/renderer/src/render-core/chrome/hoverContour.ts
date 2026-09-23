/**
 * The world-space contour the hover outline traces.
 *
 * ONE rule, not a list of types: ask the hit test what shape it measures for
 * this element (`nodeHitContour`), and outline exactly that. Where the hit test
 * has no contour and falls back to the element's box — text, a slice, a group,
 * an instance — the box is handed over as a contour of its own, through the
 * same `rectToSubPath` a rectangle's own outline comes from. So the outline and
 * the click agree by construction rather than by two lists staying in step, and
 * text and slice come out rectangular without anything here naming them.
 *
 * The contour is NOT widened by the stroke and NOT widened by the pointing
 * allowance. It is the shape's own geometry, which is what today's outline
 * already is (the transform box rather than the visual bounds). The allowance
 * decides WHICH element is hovered, and that element is the one outlined; it is
 * not a halo drawn at the allowance distance.
 *
 * Curves ride the wire as curves. The chrome is emitted in world space and
 * projected at draw time with the same viewport as the tile blit, so a polyline
 * resolved here would have to be resolved for a zoom this module cannot see —
 * and would have to be re-emitted on every zoom change to stay smooth. Render-
 * core builds a path from the same cubics the body is painted from instead.
 */
import {
  contourVerticesFromAffine,
  type Affine2D,
  type WorldContourVertex,
} from '@repo/engine/geometry';
import type { BaseNode, SubPath } from '@repo/engine/nodes';
import { rectToSubPath } from '@repo/engine/paths';
import { nodeHitContour } from '@repo/engine/scene';
import type { FlatChromeContourVertex } from './encodeChrome';

/**
 * The most vertices one hover outline may put on the wire.
 *
 * The count rides a u16, so SOME ceiling is forced; this one is far below that
 * and keeps a hover's cost bounded (28 bytes a vertex, re-encoded whenever the
 * pointer moves onto something new). An authored or imported path past it falls
 * back to its box rather than to nothing — a coarser promise, but still an
 * outline on the element the click will take.
 */
export const HOVER_CONTOUR_MAX_VERTICES = 4096;

function countVertices(subPaths: readonly SubPath[]): number {
  let total = 0;
  for (const subPath of subPaths) total += subPath.vertices.length;
  return total;
}

/**
 * Every coordinate this vertex carries is a number. The check is over the
 * PLACED vertex, which is not what `nodeHitContour` already checked: it guards
 * the contour's local box, and a perfectly finite contour under a non-finite or
 * singular affine still lands nowhere. (Render-core makes the same check a
 * third time on the bytes it decodes, for the different reason that a decoder
 * trusts nothing it is handed.)
 */
function isFiniteVertex(vertex: WorldContourVertex): boolean {
  const points = [vertex.anchor, vertex.handleIn, vertex.handleOut];
  return points.every(
    (point) =>
      point === null || (Number.isFinite(point.x) && Number.isFinite(point.y)),
  );
}

/**
 * Build the hover outline's world-space contour for one element, or `null` when
 * there is nothing measurable to draw.
 *
 * `node` must already carry whatever the live gesture has changed about it (its
 * size, its corner radii), and `localToWorld` must be that element's COMPLETE
 * effective local-to-world affine — a projected origin plus a rotation drops
 * ancestor shear, composed axis scale and mirroring, and puts the outline off
 * the shape it is outlining.
 */
export function hoverContourVertices(
  node: BaseNode,
  localToWorld: Affine2D,
): FlatChromeContourVertex[] | null {
  // "There is no contour, so use the box" is the CALLER's rule, not the
  // engine's: `nodeHitContour` deliberately answers `null` rather than a box,
  // because a box is not a contour and each caller states its own.
  //
  // The box is the SAME one either way — the element's `width × height` from
  // its local origin, carried by the affine it is passed. That is what is built
  // below, and it is what the hit test's `nodeBoxDistance` measures against
  // (widened by a visible stroke's reach, exactly as a contour's is). So the
  // block a click takes and the block this outlines are one block, and a turned
  // element is grabbed where it is drawn rather than in an upright rectangle
  // beside it.
  const { width, height } = node.components.transform;
  const boxContour = (): SubPath[] => [
    rectToSubPath({ x: 0, y: 0, width, height }),
  ];

  const hit = nodeHitContour(node);
  let subPaths = hit?.subPaths ?? boxContour();
  if (countVertices(subPaths) > HOVER_CONTOUR_MAX_VERTICES) {
    subPaths = boxContour();
  }

  const world = contourVerticesFromAffine(subPaths, localToWorld);
  if (world.length === 0 || !world.every(isFiniteVertex)) return null;

  return world.map((vertex) => ({
    ax: vertex.anchor.x,
    ay: vertex.anchor.y,
    inX: vertex.handleIn?.x ?? 0,
    inY: vertex.handleIn?.y ?? 0,
    outX: vertex.handleOut?.x ?? 0,
    outY: vertex.handleOut?.y ?? 0,
    hasIn: vertex.handleIn !== null,
    hasOut: vertex.handleOut !== null,
    startsSubPath: vertex.startsSubPath,
  }));
}

/** Renderer-owned, weak cache of revision-qualified world contours.
 * Pan/zoom and selection membership do not change world geometry. Reuse it
 * until the source revision, node snapshot or effective affine changes.
 * Weak keys release geometry with its source snapshot; live previews cannot
 * reuse a committed contour with a different transform or node snapshot.
 */
export class HoverContourCache {
  private readonly entries = new WeakMap<
    BaseNode,
    {
      revision: number;
      affine: Affine2D;
      contour: FlatChromeContourVertex[] | null;
    }
  >();

  get(
    node: BaseNode,
    affine: Affine2D,
    revision: number,
  ): FlatChromeContourVertex[] | null {
    const entry = this.entries.get(node);
    if (
      entry &&
      entry.revision === revision &&
      entry.affine.a === affine.a &&
      entry.affine.b === affine.b &&
      entry.affine.c === affine.c &&
      entry.affine.d === affine.d &&
      entry.affine.tx === affine.tx &&
      entry.affine.ty === affine.ty
    )
      return entry.contour;
    const contour = hoverContourVertices(node, affine);
    this.entries.set(node, { revision, affine: { ...affine }, contour });
    return contour;
  }
}
