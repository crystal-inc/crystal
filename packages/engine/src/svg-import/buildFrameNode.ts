import { createNode } from '../nodes/factory';
import type { BaseNode } from '../nodes/types';

const DEFAULT_SVG_SIZE = 100;

interface SvgRootAttrs {
  viewBox?: string;
  width?: string;
  height?: string;
}

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function parseLengthAttr(v: string | undefined): number | null {
  if (v === undefined) return null;
  // Percentage means "fit container" — not meaningful for a static import.
  if (v.endsWith('%')) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Parse the SVG root's viewBox attribute. Returns null when missing or malformed. */
export function parseViewBox(raw: string | undefined): ViewBox | null {
  if (!raw) return null;
  const parts = raw.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || !parts.every((n) => Number.isFinite(n))) return null;
  return { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! };
}

/**
 * Compute the SVG root frame's outer dimensions.
 *
 * Priority: `width`/`height` attributes (in user units, stripped of trailing
 * `px`) > `viewBox` width/height > a 100×100 default. Matches Figma's import
 * behavior: an SVG with `width="800px" height="800px" viewBox="0 0 32 32"`
 * imports as an 800×800 frame (the user's stated rendered size), with content
 * scaled from viewBox-space to frame-space.
 */
export function resolveRootSize(attrs: SvgRootAttrs): { width: number; height: number } {
  const w = parseLengthAttr(attrs.width);
  const h = parseLengthAttr(attrs.height);
  if (w !== null && h !== null) return { width: w, height: h };

  const viewBox = parseViewBox(attrs.viewBox);
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    return { width: viewBox.width, height: viewBox.height };
  }
  return { width: DEFAULT_SVG_SIZE, height: DEFAULT_SVG_SIZE };
}

/**
 * Build the SVG transform string that maps viewBox space to frame space.
 *
 * When viewBox dimensions differ from the frame dimensions, content needs to
 * be scaled (so an icon with `viewBox="0 0 32 32"` displayed in an 800×800
 * frame is 25× larger than its raw path coordinates). A non-zero viewBox
 * origin (e.g. `viewBox="0 -960 960 960"`) is handled by the translate.
 *
 * svgpath applies transforms right-to-left — `"scale(s) translate(-vbx -vby)"`
 * means each point is translated first, then scaled. Identity scales/translates
 * are emitted unconditionally; svgpath treats them as the identity matrix, no
 * special-casing needed.
 *
 * `preserveAspectRatio` letter-boxing (`xMidYMid meet` etc.) is deferred —
 * real icons almost always have matching frame/viewBox aspect ratios.
 */
export function computeViewBoxTransform(
  viewBox: ViewBox | null,
  frameSize: { width: number; height: number },
): string {
  if (!viewBox) return '';
  const sx = frameSize.width / viewBox.width;
  const sy = frameSize.height / viewBox.height;
  return `scale(${sx} ${sy}) translate(${-viewBox.x} ${-viewBox.y})`;
}

/** Create the root frame node for an imported SVG. */
export function buildRootFrame(size: { width: number; height: number }, name = 'SVG'): BaseNode {
  const node = createNode('frame', {
    transform: { x: 0, y: 0, width: size.width, height: size.height, rotation: 0 },
    children: { clipContent: false },
    fills: { fills: [] },
  });
  return { ...node, name };
}
