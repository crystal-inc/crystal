/**
 * Shared path-edit-overlay geometry — the SINGLE source of truth for mapping a
 * path node's LOCAL vertices + bezier handles into WORLD space. Both the live
 * PixiJS `PathEditRenderer` (which then projects world → screen for its draw)
 * and the engine-drawn chrome pass (`collectPathEditChrome` → world-space wire
 * records) compute from this helper so the two renderers can never drift.
 *
 * THE BUG THIS FIXES: the old `PathEditRenderer` placed vertices at
 * `(v.x + node.transform.x) * scale + viewport.x`, using the node's PLAIN local
 * transform — so it ignored (a) the node's ROTATION, (b) any ANCESTOR world
 * offset (a path nested in a frame was mispositioned), and (c) PRESENCE overrides
 * (a live drag of the path node didn't move the overlay). The fix routes through
 * the node's EFFECTIVE world transform (presence-aware world origin + rotation;
 * ancestor offset is already folded into `getEffectiveWorldTransform`) and
 * rotates each local point about the node's world center — matching exactly how
 * `SelectionRenderer` / the chrome selection box place a rotated node's corners.
 *
 * `handleIn` / `handleOut` are OFFSETS relative to their vertex (the engine
 * model); this helper resolves them to ABSOLUTE world endpoints so downstream
 * consumers just draw/project a point.
 */
import type { PathComponent } from '@repo/engine/nodes';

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
 * Map every vertex of `path` (across all subpaths, flattened) into WORLD space
 * under `frame`. Each local point `(lx, ly)` is offset by the world origin then
 * rotated about the node's world center by `frame.rotationDeg`, mirroring the
 * renderer's center-pivot rotation model. Handle offsets are added to their
 * vertex's LOCAL point before the same transform, so the resolved endpoint is
 * absolute world space.
 */
export function pathEditVerticesWorld(
  path: PathComponent,
  frame: PathEditWorldFrame,
): PathEditVertexWorld[] {
  const { originX, originY, rotationDeg, width, height } = frame;
  // Rotation pivot = the node's world center (same as the selection box).
  const cx = originX + width / 2;
  const cy = originY + height / 2;
  const rad = (rotationDeg * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);

  // Transform a LOCAL point (relative to the node's local origin) to world:
  // add the world origin, then rotate about the world center.
  const toWorld = (lx: number, ly: number): WorldPoint => {
    const wx = originX + lx;
    const wy = originY + ly;
    const ox = wx - cx;
    const oy = wy - cy;
    return { x: cx + ox * cos - oy * sin, y: cy + ox * sin + oy * cos };
  };

  const out: PathEditVertexWorld[] = [];
  for (const subPath of path.subPaths) {
    for (const v of subPath.vertices) {
      out.push({
        anchor: toWorld(v.x, v.y),
        handleIn: v.handleIn ? toWorld(v.x + v.handleIn.x, v.y + v.handleIn.y) : null,
        handleOut: v.handleOut ? toWorld(v.x + v.handleOut.x, v.y + v.handleOut.y) : null,
      });
    }
  }
  return out;
}
