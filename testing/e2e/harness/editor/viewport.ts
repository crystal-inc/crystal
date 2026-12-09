import { elementBounds } from '../core/accessibility/element.ts';
import {
  pointInBounds,
  type Point,
  type Rect,
  type RelativePoint,
} from '../core/input/input.ts';

/**
 * Canvas-space coordinate arithmetic. Every method resolves an AX-detected
 * canvas element first through the injected `resolveRoot`.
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
}

export function createCanvasViewport(
  resolveRoot: () => Promise<WebdriverIO.Element>,
  resolveVisibleBounds?: () => Promise<Rect>,
): CanvasViewport {
  async function bounds(): Promise<Rect> {
    if (resolveVisibleBounds !== undefined) return resolveVisibleBounds();
    return elementBounds(await resolveRoot());
  }

  return Object.freeze({
    bounds,
    async point(relative?: RelativePoint): Promise<Point> {
      return pointInBounds(await bounds(), relative);
    },
  });
}
