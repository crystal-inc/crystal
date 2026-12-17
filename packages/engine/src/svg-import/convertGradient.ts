import type { INode } from 'svgson';
import { cssToRgba, normalizeColorStops } from '@repo/paint';
import type {
  CreateColorStopOptions,
  LinearGradientPaint,
  RadialGradientPaint,
  ColorStop,
} from '@repo/paint';
import svgpath from 'svgpath';
import { parseDeclarations } from './cssDeclarations';

interface ElementBox {
  width: number;
  height: number;
}

function applyTransformToPoint(
  t: string,
  x: number,
  y: number,
): { x: number; y: number } {
  if (!t) return { x, y };
  let outX = x,
    outY = y;
  svgpath(`M ${x} ${y}`)
    .transform(t)
    .abs()
    .iterate((seg) => {
      if (seg[0] === 'M') {
        outX = seg[1] as number;
        outY = seg[2] as number;
      }
    });
  return { x: outX, y: outY };
}

function num(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function readStopAttr(stop: INode, key: string, fallback: string): string {
  const inline = parseDeclarations(stop.attributes.style);
  return inline[key] ?? stop.attributes[key] ?? fallback;
}

/**
 * SVG stops: an offset is clamped to 0..1 and raised to the largest offset
 * before it, and `stop-opacity` is clamped to 0..1 (SVG 1.1, 13.2.4).
 */
function parseStops(node: INode, elementOpacity: number): ColorStop[] {
  const stops: CreateColorStopOptions[] = [];
  let previous = 0;
  for (const child of node.children ?? []) {
    if (child.name !== 'stop') continue;
    const rgba = cssToRgba(readStopAttr(child, 'stop-color', 'black'));
    if (!rgba) continue;
    const offsetRaw = readStopAttr(child, 'offset', '0');
    const offset = offsetRaw.endsWith('%')
      ? parseFloat(offsetRaw) / 100
      : parseFloat(offsetRaw);
    previous = Math.max(previous, Number.isFinite(offset) ? offset : 0);
    const stopOpacity = parseFloat(readStopAttr(child, 'stop-opacity', '1'));
    const opacity = Number.isFinite(stopOpacity)
      ? Math.max(0, Math.min(1, stopOpacity))
      : 1;
    stops.push({
      position: previous,
      color: { ...rgba, a: rgba.a * opacity * elementOpacity },
    });
  }
  return normalizeColorStops(stops);
}

/** Divide guarding against a degenerate (zero-size) element bbox. */
function safeDiv(a: number, b: number): number {
  return b === 0 ? 0.5 : a / b;
}

export function convertLinearGradient(
  node: INode,
  elementBox: ElementBox,
  elementOpacity: number,
): LinearGradientPaint | undefined {
  // SVG defaults: x1=0 y1=0 x2=1 y2=0; gradientUnits=objectBoundingBox
  const gradientUnits = node.attributes.gradientUnits ?? 'objectBoundingBox';
  const x1 = num(node.attributes.x1, 0);
  const y1 = num(node.attributes.y1, 0);
  const x2 = num(
    node.attributes.x2,
    gradientUnits === 'objectBoundingBox' ? 1 : 0,
  );
  const y2 = num(node.attributes.y2, 0);

  // In objectBoundingBox, coords are 0-1 relative to the element; scale up so
  // the angle math operates in user-space pixels. userSpaceOnUse coords are
  // already in user-space.
  const sx = gradientUnits === 'objectBoundingBox' ? elementBox.width : 1;
  const sy = gradientUnits === 'objectBoundingBox' ? elementBox.height : 1;
  const gradTransform = node.attributes.gradientTransform ?? '';
  const p1 = applyTransformToPoint(gradTransform, x1 * sx, y1 * sy);
  const p2 = applyTransformToPoint(gradTransform, x2 * sx, y2 * sy);
  const angle = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;

  const stops = parseStops(node, elementOpacity);
  if (stops.length === 0) return undefined;

  return { type: 'linear-gradient', stops, angle };
}

export function convertRadialGradient(
  node: INode,
  elementBox: ElementBox,
  elementOpacity: number,
): RadialGradientPaint | undefined {
  const gradientUnits = node.attributes.gradientUnits ?? 'objectBoundingBox';
  const cx = num(
    node.attributes.cx,
    gradientUnits === 'objectBoundingBox' ? 0.5 : elementBox.width / 2,
  );
  const cy = num(
    node.attributes.cy,
    gradientUnits === 'objectBoundingBox' ? 0.5 : elementBox.height / 2,
  );
  const r = num(
    node.attributes.r,
    gradientUnits === 'objectBoundingBox'
      ? 0.5
      : Math.min(elementBox.width, elementBox.height) / 2,
  );

  const stops = parseStops(node, elementOpacity);
  if (stops.length === 0) return undefined;

  // Apply `gradientTransform` in the gradient's native space:
  //   - objectBoundingBox: cx/cy and transform both live in 0-1 space.
  //   - userSpaceOnUse: cx/cy and transform in user units; then normalise
  //     to 0-1 against the element bbox.
  // Engine `RadialGradientPaint` always wants normalised 0-1 coords.
  //
  // Radius ignores `gradientTransform`'s scale component on purpose: a
  // full transform would turn a circle into an ellipse with a rotation,
  // which our model can't represent without breaking compatibility.
  // Real-world SVG gradients use translate/rotate on the radial: the
  // visible result is identical with this simplification.
  const gradTransform = node.attributes.gradientTransform ?? '';
  const t = applyTransformToPoint(gradTransform, cx, cy);
  if (gradientUnits === 'userSpaceOnUse') {
    return {
      type: 'radial-gradient',
      stops,
      center: {
        x: safeDiv(t.x, elementBox.width),
        y: safeDiv(t.y, elementBox.height),
      },
      radius: {
        x: safeDiv(r, elementBox.width),
        y: safeDiv(r, elementBox.height),
      },
    };
  }
  return {
    type: 'radial-gradient',
    stops,
    center: { x: t.x, y: t.y },
    radius: { x: r, y: r },
  };
}
