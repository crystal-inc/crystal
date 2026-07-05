/**
 * Shared selection-chrome geometry — the SINGLE source of truth for the
 * selection box corners, the 8 transform handles, and which handles a node
 * shows. Both the live PixiJS `SelectionRenderer` (screen-space draw + hit-test)
 * and the engine-drawn chrome pass (`ChromeStateBuilder` → world-space wire
 * records) compute from these helpers so the two renderers can never drift.
 *
 * The wire carries WORLD-space boxes (render-core projects to screen at draw
 * time); the Pixi path needs SCREEN-space corners + handle points. This module
 * exposes both: `handleMaskForNode` (renderer-agnostic) feeds the wire, while
 * `screenBoxFromWorld` / `rotatedScreenCorners` / `handlePointsFromCorners`
 * back the Pixi draw + `chromeHitTest`.
 *
 * Handle-bit order MUST match the Rust `draw_handles` bit order
 * (`render/chrome.rs`): 0=nw 1=ne 2=se 3=sw 4=n 5=e 6=s 7=w — corners first
 * (bits 0–3), then edge midpoints (bits 4–7).
 */
import type { Point, HandlePosition } from '@repo/engine/geometry';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';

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

/** A screen-space (or world-space) box: top-left + size + rotation in degrees. */
export interface ChromeScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

/** A node's effective world transform box (what the wire records carry). */
export interface ChromeWorldBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/**
 * Which of the 8 handles this node should expose. Non-text nodes show all
 * eight. Text nodes restrict by `autoResize`: `auto-width` shows only the
 * e/w side handles (width is user-controlled, height auto), `auto-height`
 * shows sides + corners (no top/bottom mid), `fixed` shows all.
 *
 * Mirrors `SelectionRenderer.filterHandlesForNode` exactly — same allow-lists.
 */
export function handleMaskForNode(node: BaseNode): number {
  if (!hasComponent(node, 'text')) return ALL_HANDLES_MASK;
  const autoResize = node.components.text?.autoResize ?? 'auto-width';
  if (autoResize === 'fixed') return ALL_HANDLES_MASK;

  if (autoResize === 'auto-width') {
    return HANDLE_BIT.e | HANDLE_BIT.w;
  }
  // auto-height: sides + corners, no n/s mid.
  return (
    HANDLE_BIT.e | HANDLE_BIT.w | HANDLE_BIT.nw | HANDLE_BIT.ne | HANDLE_BIT.se | HANDLE_BIT.sw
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
  };
}

/**
 * The four rotated screen corners of a box, in nw, ne, se, sw order. Rotation
 * is about the box center. Matches `SelectionRenderer.getRotatedCorners`.
 */
export function rotatedScreenCorners(box: ChromeScreenBox): [Point, Point, Point, Point] {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rad = (box.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = box.w / 2;
  const hh = box.h / 2;
  return [
    { x: cx + -hw * cos - -hh * sin, y: cy + -hw * sin + -hh * cos },
    { x: cx + hw * cos - -hh * sin, y: cy + hw * sin + -hh * cos },
    { x: cx + hw * cos - hh * sin, y: cy + hw * sin + hh * cos },
    { x: cx + -hw * cos - hh * sin, y: cy + -hw * sin + hh * cos },
  ];
}

/** The 8 handle screen points derived from the 4 rotated corners. */
export function handlePointsFromCorners(
  corners: [Point, Point, Point, Point],
): Record<HandlePosition, Point> {
  const [nw, ne, se, sw] = corners;
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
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
