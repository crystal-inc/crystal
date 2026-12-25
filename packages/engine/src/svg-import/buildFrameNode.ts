import { createNode } from '../nodes/factory';
import type { BaseNode } from '../nodes/types';
import type { Affine2D } from '../geometry/affine';

const DEFAULT_SVG_SIZE = 100;

interface SvgRootAttrs {
  viewBox?: string;
  width?: string;
  height?: string;
  preserveAspectRatio?: string;
}

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

type AlignX = 'Min' | 'Mid' | 'Max';
type AlignY = 'Min' | 'Mid' | 'Max';
export interface PreserveAspectRatio {
  alignX: AlignX;
  alignY: AlignY;
  meetOrSlice: 'meet' | 'slice' | 'none';
}

const DEFAULT_PAR: PreserveAspectRatio = {
  alignX: 'Mid',
  alignY: 'Mid',
  meetOrSlice: 'meet',
};
const PAR_PATTERN = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/;

/**
 * Parse `preserveAspectRatio` per SVG spec: `<align> [<meetOrSlice>]`.
 *
 * `none` is special: scale x and y independently (no aspect ratio
 * preservation). Default per SVG spec is `xMidYMid meet`.
 */
export function parsePreserveAspectRatio(
  raw: string | undefined,
): PreserveAspectRatio {
  if (!raw) return DEFAULT_PAR;
  const tokens = raw.trim().split(/\s+/);
  const align = tokens[0] ?? '';
  if (align === 'none')
    return { alignX: 'Mid', alignY: 'Mid', meetOrSlice: 'none' };

  const match = align.match(PAR_PATTERN);
  if (!match) return DEFAULT_PAR;
  const meetOrSlice = tokens[1] === 'slice' ? 'slice' : 'meet';
  return {
    alignX: match[1] as AlignX,
    alignY: match[2] as AlignY,
    meetOrSlice,
  };
}

function parseLengthAttr(v: string | undefined): number | null {
  if (v === undefined) return null;
  // Percentage means "fit container", not meaningful for a static import.
  if (v.endsWith('%')) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parse the SVG root's viewBox attribute. Returns null when missing,
 * malformed, or describes an empty / negative region.
 *
 * Per SVG spec a viewBox with zero or negative width/height is invalid
 * (the visible region collapses to nothing). Treating it as "no viewBox"
 * here means `computeViewBoxTransform` returns its empty-string fast path
 * and content stays in raw coords: no `Infinity` / `NaN` leaks into the
 * svgpath transform string from `frameSize / 0`. Negative x / y are fine;
 * the spec allows shifted viewBox origins.
 */
export function parseViewBox(raw: string | undefined): ViewBox | null {
  if (!raw) return null;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || !parts.every((n) => Number.isFinite(n)))
    return null;
  const [x, y, width, height] = parts as [number, number, number, number];
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * Compute the SVG root frame's outer dimensions.
 *
 * Priority: `width`/`height` attributes (in user units, stripped of trailing
 * `px`) > `viewBox` width/height > a 100×100 default. Standard design-tool
 * import behavior: an SVG with `width="800px" height="800px" viewBox="0 0 32 32"`
 * imports as an 800×800 frame (the user's stated rendered size), with content
 * scaled from viewBox-space to frame-space.
 */
export function resolveRootSize(attrs: SvgRootAttrs): {
  width: number;
  height: number;
} {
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
 * `preserveAspectRatio` handling:
 *   - `none`           → independent x/y scale (stretch to fit, the default
 *                        before this was added).
 *   - `<align> meet`   → uniform scale = min(sx, sy); content letter-boxed,
 *                        aligned via `xAlign`/`yAlign`.
 *   - `<align> slice`  → uniform scale = max(sx, sy); content overflows,
 *                        aligned via `xAlign`/`yAlign` (frame still clips
 *                        visually because the imported root frame is the
 *                        viewport).
 *
 * The emitted transform reads right-to-left under svgpath: each point is
 * translated to viewBox-origin first, then scaled, then translated again to
 * apply alignment offset. Identity scales/translates are emitted
 * unconditionally: svgpath collapses them into the identity matrix.
 */
export function computeViewBoxTransform(
  viewBox: ViewBox | null,
  frameSize: { width: number; height: number },
  par: PreserveAspectRatio = DEFAULT_PAR,
): string {
  if (!viewBox) return '';
  const { sx, sy, tx, ty } = viewBoxScaleAndOffset(viewBox, frameSize, par);
  return `translate(${tx} ${ty}) scale(${sx} ${sy}) translate(${-viewBox.x} ${-viewBox.y})`;
}

/**
 * `computeViewBoxTransform` as a matrix: viewBox space → frame space, for geometry already
 * held as vertices rather than path data.
 */
export function viewBoxAffine(
  viewBox: ViewBox,
  frameSize: { width: number; height: number },
  par: PreserveAspectRatio = DEFAULT_PAR,
): Affine2D {
  const { sx, sy, tx, ty } = viewBoxScaleAndOffset(viewBox, frameSize, par);
  return {
    a: sx,
    b: 0,
    c: 0,
    d: sy,
    tx: tx - sx * viewBox.x,
    ty: ty - sy * viewBox.y,
  };
}

function viewBoxScaleAndOffset(
  viewBox: ViewBox,
  frameSize: { width: number; height: number },
  par: PreserveAspectRatio,
): { sx: number; sy: number; tx: number; ty: number } {
  const sxRaw = frameSize.width / viewBox.width;
  const syRaw = frameSize.height / viewBox.height;

  let sx = sxRaw;
  let sy = syRaw;
  if (par.meetOrSlice !== 'none') {
    const uniform =
      par.meetOrSlice === 'meet'
        ? Math.min(sxRaw, syRaw)
        : Math.max(sxRaw, syRaw);
    sx = uniform;
    sy = uniform;
  }

  const slack = (
    size: number,
    vbSize: number,
    scale: number,
    align: AlignX | AlignY,
  ): number => {
    const remaining = size - vbSize * scale;
    if (align === 'Min') return 0;
    if (align === 'Max') return remaining;
    return remaining / 2;
  };
  return {
    sx,
    sy,
    tx: slack(frameSize.width, viewBox.width, sx, par.alignX),
    ty: slack(frameSize.height, viewBox.height, sy, par.alignY),
  };
}

/** Create the root frame node for an imported SVG. */
export function buildRootFrame(
  size: { width: number; height: number },
  name = 'SVG',
): BaseNode {
  const node = createNode('frame', {
    transform: {
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
      rotation: 0,
    },
    children: { clipContent: false },
    fills: { fills: [] },
  });
  return { ...node, name };
}
