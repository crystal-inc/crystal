import { browser } from "@wdio/globals";

import { elementBounds } from "../../core/accessibility/element.ts";
import type { E2ETarget } from "../../core/runtime/target.ts";
import type { AutomationProfile } from "../../core/runtime/automationProfile.ts";
import { decodeRgbaImage } from "./pngComparison.ts";

/** A colour actually rasterized on the canvas, 0-255 per channel. */
export interface CanvasPixel {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/**
 * Where to sample, as a fraction of the node's box: `0..1` lies inside it and
 * `0.5, 0.5` is its centre. Values outside that range sample AROUND the node,
 * which is where its drop shadows and outside strokes land — the only way to
 * observe an effect that paints beyond the box it belongs to.
 */
export interface CanvasSamplePoint {
  readonly x: number;
  readonly y: number;
}

const CENTER: CanvasSamplePoint = { x: 0.5, y: 0.5 };

/** One box-width of reach on each side is enough for any effect worth probing. */
const MIN_FRACTION = -1;
const MAX_FRACTION = 2;

function requireFraction(value: number, axis: string): void {
  if (!Number.isFinite(value) || value < MIN_FRACTION || value > MAX_FRACTION) {
    throw new Error(
      `Canvas sample point ${axis} must be a ${MIN_FRACTION}..${MAX_FRACTION} fraction of the node box`,
    );
  }
}

/**
 * Read the colour the renderer actually produced inside a named canvas node.
 *
 * This is the ONLY harness observation that answers "what is on the canvas",
 * and it exists because every other observation can pass while the canvas is
 * blank: the accessibility mirror, the selection outline and the inspector all
 * describe the MODEL, so a node whose pixels are missing entirely still reports
 * the right name, bounds and property values. A rendering regression is only
 * catchable here.
 *
 * The node box comes from the accessibility mirror and the pixels from a
 * screenshot of the canvas root, so the two are related by one scale factor
 * (device pixel ratio) rather than by any renderer-internal coordinate math the
 * test would then be duplicating.
 */
export async function readCanvasNodePixel(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  canvasRoot: WebdriverIO.Element,
  node: WebdriverIO.Element,
  at: CanvasSamplePoint = CENTER,
): Promise<CanvasPixel> {
  requireFraction(at.x, "x");
  requireFraction(at.y, "y");

  const root = await elementBounds(canvasRoot);
  const box = await elementBounds(node);
  const png = Buffer.from(
    await browser.takeElementScreenshot(canvasRoot.elementId),
    "base64",
  );
  const image = decodeRgbaImage(png, "Canvas screenshot");

  // One scale per axis: the screenshot is in device pixels, the accessibility
  // boxes in logical points. Deriving it from the SAME element both rects are
  // measured against keeps this correct on Retina and non-Retina alike.
  const scaleX = image.width / root.width;
  const scaleY = image.height / root.height;
  const x = Math.round((box.x - root.x + box.width * at.x) * scaleX);
  const y = Math.round((box.y - root.y + box.height * at.y) * scaleY);
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) {
    throw new Error(
      `Canvas sample point (${x}, ${y}) lies outside the ${image.width}x${image.height} canvas screenshot`,
    );
  }

  const offset = (y * image.width + x) * 4;
  return Object.freeze({
    r: image.data[offset] ?? 0,
    g: image.data[offset + 1] ?? 0,
    b: image.data[offset + 2] ?? 0,
    a: image.data[offset + 3] ?? 0,
  });
}

/** Whether two sampled colours are equal within `tolerance` per channel. */
export function pixelsMatch(
  actual: CanvasPixel,
  expected: CanvasPixel,
  tolerance = 8,
): boolean {
  return (
    Math.abs(actual.r - expected.r) <= tolerance &&
    Math.abs(actual.g - expected.g) <= tolerance &&
    Math.abs(actual.b - expected.b) <= tolerance &&
    Math.abs(actual.a - expected.a) <= tolerance
  );
}

export function formatPixel(pixel: CanvasPixel): string {
  return `rgba(${pixel.r}, ${pixel.g}, ${pixel.b}, ${pixel.a})`;
}
