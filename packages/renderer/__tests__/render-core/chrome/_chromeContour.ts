import type { Point } from '@repo/engine/geometry';
import type { FlatChromeContourVertex } from '../../../src/render-core/chrome/encodeChrome';

/**
 * The anchor points of a wire contour, in order — the hover outline read back as
 * the shape it describes.
 *
 * A vertex carries its bezier handles ABSOLUTE alongside its anchor, so every
 * suite that wants to say "the outline is these four corners" has to pick `ax` /
 * `ay` out of it first. Doing that once means a suite states the corners and not
 * the field names, and the two collectors' suites cannot drift into reading the
 * same wire two ways.
 */
export function contourAnchors(
  contour: readonly FlatChromeContourVertex[],
): Point[] {
  return contour.map((vertex) => ({ x: vertex.ax, y: vertex.ay }));
}
