/**
 * Shared path-edit-overlay geometry — the SINGLE source of truth for mapping a
 * path node's LOCAL vertices + bezier handles into WORLD space. The chrome pass
 * (`collectPathEditChrome` → world-space wire records) computes from this helper.
 *
 * Vertices cannot be placed from a projected world origin + rotation because
 * that discards ancestor shear, composed axis scale, and mirroring. The chrome
 * collector therefore supplies the node's complete EFFECTIVE local-to-world
 * affine, including presence overrides.
 *
 * `handleIn` / `handleOut` are OFFSETS relative to their vertex (the engine
 * model); this helper resolves them to ABSOLUTE world endpoints so downstream
 * consumers just draw/project a point.
 */
import type { PathComponent } from '../nodes';
import { mapAffinePoint, transformAffine, type Affine2D } from './affine';

/** A world-space point. */
export interface WorldPoint {
  x: number;
  y: number;
}

/** One vertex's world geometry: anchor + the two optional handle endpoints. */
export interface PathEditVertexWorld {
  anchor: WorldPoint;
  /** Absolute world endpoint of the in-handle, or null when absent. */
  handleIn: WorldPoint | null;
  /** Absolute world endpoint of the out-handle, or null when absent. */
  handleOut: WorldPoint | null;
}

/** The node's effective world placement, as returned by `getEffectiveWorldTransform`. */
export interface PathEditWorldFrame {
  /** World origin (top-left) of the node's transform box. */
  originX: number;
  originY: number;
  /** World rotation in DEGREES (the engine's transform unit). */
  rotationDeg: number;
  /** Effective local width/height (for the rotation pivot at the box center). */
  width: number;
  height: number;
}

/**
 * Compatibility projection for callers that hold an origin/rotation frame.
 * The frame is first converted through the canonical transform affine, then the
 * complete affine mapper below resolves every anchor and handle endpoint.
 */
export function pathEditVerticesWorld(
  path: PathComponent,
  frame: PathEditWorldFrame,
): PathEditVertexWorld[] {
  const { originX, originY, rotationDeg, width, height } = frame;
  return pathEditVerticesFromAffine(
    path,
    transformAffine({
      x: originX,
      y: originY,
      width,
      height,
      rotation: rotationDeg,
      skew: 0,
      flipHorizontal: false,
    }),
  );
}

/** Map path anchors and absolute handle endpoints through a complete affine. */
export function pathEditVerticesFromAffine(
  path: PathComponent,
  localToWorld: Affine2D,
): PathEditVertexWorld[] {
  const toWorld = (x: number, y: number): WorldPoint =>
    mapAffinePoint(localToWorld, { x, y });

  const out: PathEditVertexWorld[] = [];
  for (const subPath of path.subPaths) {
    for (const v of subPath.vertices) {
      out.push({
        anchor: toWorld(v.x, v.y),
        handleIn: v.handleIn
          ? toWorld(v.x + v.handleIn.x, v.y + v.handleIn.y)
          : null,
        handleOut: v.handleOut
          ? toWorld(v.x + v.handleOut.x, v.y + v.handleOut.y)
          : null,
      });
    }
  }
  return out;
}
