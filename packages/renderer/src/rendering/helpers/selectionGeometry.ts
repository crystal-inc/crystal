import { isLinearSegmentNode } from '../../selection/linearSegmentSelection';
/**
 * Shared selection-chrome geometry — the SINGLE source of truth for the
 * selection box corners, the 8 transform handles, and which handles a node
 * shows. The chrome pass (`ChromeStateBuilder` → world-space wire records) and
 * interaction hit-testing compute from these helpers so they cannot drift.
 *
 * The wire carries WORLD-space boxes (render-core projects to screen at draw
 * time); interaction hit-testing needs SCREEN-space corners + handle points. This module
 * exposes both: `handleMaskForNode` (renderer-agnostic) feeds the wire, while
 * `screenBoxFromWorld` / `rotatedScreenCorners` / `handlePointsFromCorners`
 * back `chromeHitTest`.
 *
 * Handle-bit order MUST match the Rust `draw_handles` bit order
 * (`render/chrome.rs`): 0=nw 1=ne 2=se 3=sw 4=n 5=e 6=s 7=w — corners first
 * (bits 0–3), then edge midpoints (bits 4–7).
 */
import {
  getRotatedCornersWorld,
  type AffineBox,
  type Point,
  type HandlePosition,
} from '@repo/engine/geometry';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { SELECTION_HANDLE_SIZE } from '../../config';

/** Bit position per handle, mirroring the Rust chrome pass's handle order. */
export const HANDLE_BIT: Record<HandlePosition, number> = {
  nw: 1 << 0,
  ne: 1 << 1,
  se: 1 << 2,
  sw: 1 << 3,
  n: 1 << 4,
  e: 1 << 5,
  s: 1 << 6,
  w: 1 << 7,
};

/** All eight handles active. */
export const ALL_HANDLES_MASK = 0xff;

/** The zero-height axis uses its first two corners as directed endpoints. */
export const SEGMENT_ENDPOINT_MASK = HANDLE_BIT.nw | HANDLE_BIT.ne;

const CORNER_HANDLES_MASK =
  HANDLE_BIT.nw | HANDLE_BIT.ne | HANDLE_BIT.se | HANDLE_BIT.sw;

/**
 * Corner squares are screen-aligned even when their box is rotated or skewed.
 * Once any two 8px footprints overlap, hide the whole set; edge resize remains.
 * Touching edges do not count as overlap.
 */
export function maskOverlappingCornerHandles(
  mask: number,
  screenCorners: readonly Point[],
  size: number = SELECTION_HANDLE_SIZE,
): number {
  if ((mask & CORNER_HANDLES_MASK) === 0) return mask;
  for (let i = 0; i < screenCorners.length; i++) {
    const a = screenCorners[i]!;
    for (let j = i + 1; j < screenCorners.length; j++) {
      const b = screenCorners[j]!;
      if (Math.abs(a.x - b.x) < size && Math.abs(a.y - b.y) < size) {
        return mask & ~CORNER_HANDLES_MASK;
      }
    }
  }
  return mask;
}

/**
 * A screen-space (or world-space) parallelogram: top-left, SIDE LENGTHS, and
 * both angles in degrees. `skew` tilts the Y axis off perpendicular exactly as
 * the engine's `TransformComponent.skew` does — a multi-selection resize shears
 * its members, and a box that carried only `rotation` would put the handles off
 * the shape's own corners.
 */
export interface ChromeScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  skew: number;
}

/** A node's effective world transform box (what the wire records carry). */
export type ChromeWorldBox = AffineBox;

/**
 * Which of the 8 handles this node should expose. Non-text nodes show all
 * eight. Text nodes restrict by `autoResize`: `auto-width` shows only the
 * e/w side handles (width is user-controlled, height auto), `auto-height`
 * shows sides + corners (no top/bottom mid), `fixed` shows all.
 *
 * Uses the same allow-lists as the selection chrome producer.
 */
export function handleMaskForNode(node: BaseNode): number {
  if (isLinearSegmentNode(node)) return SEGMENT_ENDPOINT_MASK;
  if (!hasComponent(node, 'text')) return ALL_HANDLES_MASK;
  const autoResize = node.components.text?.autoResize ?? 'auto-width';
  if (autoResize === 'fixed') return ALL_HANDLES_MASK;

  if (autoResize === 'auto-width') {
    return HANDLE_BIT.e | HANDLE_BIT.w;
  }
  // auto-height: sides + corners, no n/s mid.
  return (
    HANDLE_BIT.e |
    HANDLE_BIT.w |
    HANDLE_BIT.nw |
    HANDLE_BIT.ne |
    HANDLE_BIT.se |
    HANDLE_BIT.sw
  );
}

/** Project a world box to a screen box: `screen = world * scale + pan`. */
export function screenBoxFromWorld(
  world: ChromeWorldBox,
  viewport: { x: number; y: number; scale: number },
): ChromeScreenBox {
  return {
    x: world.x * viewport.scale + viewport.x,
    y: world.y * viewport.scale + viewport.y,
    w: world.width * viewport.scale,
    h: world.height * viewport.scale,
    rotation: world.rotation,
    // Angles are invariant under the viewport's uniform scale + pan.
    skew: world.skew,
  };
}

/**
 * The four corners of a box, in nw, ne, se, sw order, both angles applied about
 * the box centre.
 *
 * Delegates to the engine's `getRotatedCornersWorld`, which builds the ONE
 * canonical transform matrix — the box here is already projected, and the
 * viewport is a uniform scale plus a translation, so projecting-then-mapping
 * and mapping-then-projecting give the same points. Re-deriving the corners
 * here instead would be a second copy of a formula whose shear convention has
 * to match the body's exactly, and the two would only disagree on the sheared
 * and mirrored cases nobody checks by hand.
 */
export function rotatedScreenCorners(
  box: ChromeScreenBox,
): [Point, Point, Point, Point] {
  const [nw, ne, se, sw] = getRotatedCornersWorld(
    box.x,
    box.y,
    box.w,
    box.h,
    box.rotation,
    box.skew,
  );
  return [nw!, ne!, se!, sw!];
}

/** The 8 handle screen points derived from the 4 rotated corners. */
export function handlePointsFromCorners(
  corners: [Point, Point, Point, Point],
): Record<HandlePosition, Point> {
  const [nw, ne, se, sw] = corners;
  const mid = (a: Point, b: Point): Point => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  return {
    nw,
    ne,
    se,
    sw,
    n: mid(nw, ne),
    e: mid(ne, se),
    s: mid(se, sw),
    w: mid(sw, nw),
  };
}
