import { elementBounds } from "../core/element.js";
import {
  pointInBounds,
  type Point,
  type PointerInput,
  type Rect,
  type RelativePoint,
} from "../core/input.js";

/**
 * Canvas-space coordinate arithmetic + viewport gestures. Every method resolves
 * an AX-detected canvas element first (through the injected `resolveRoot`), so a
 * relative point or a pan can only be expressed AFTER the canvas has been located
 * by accessibility — never a raw coordinate-first lookup.
 *
 * `resolveRoot` is injected (rather than importing `resolveCanvasRoot`) so this
 * module stays free of a canvas.ts ↔ viewport.ts import cycle and is unit-testable
 * with a fake root.
 */
export interface CanvasViewport {
  /** The AX-reported bounds of the canvas surface. */
  bounds(): Promise<Rect>;
  /** A viewport point at `relative` inside the AX-detected canvas bounds. */
  point(relative?: RelativePoint): Promise<Point>;
  /** Scroll the canvas by a wheel delta (the product's plain-wheel pan). */
  pan(delta: Point): Promise<void>;
}

export function createCanvasViewport(
  input: PointerInput,
  resolveRoot: () => Promise<WebdriverIO.Element>,
): CanvasViewport {
  async function bounds(): Promise<Rect> {
    return elementBounds(await resolveRoot());
  }

  return Object.freeze({
    bounds,
    async point(relative?: RelativePoint): Promise<Point> {
      return pointInBounds(await bounds(), relative);
    },
    async pan(delta: Point): Promise<void> {
      // Deltas are validated for finiteness by `input.wheel` itself.
      await input.wheel(await bounds(), {
        deltaX: delta.x,
        deltaY: delta.y,
      });
    },
  });
}
