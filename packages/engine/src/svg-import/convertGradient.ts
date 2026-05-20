import type { INode } from 'svgson';
import { cssToRgba } from '@repo/paint';
import type { LinearGradientPaint, RadialGradientPaint, ColorStop } from '@repo/paint';
import svgpath from 'svgpath';

interface ElementBox {
  width: number;
  height: number;
}

function applyTransformToPoint(t: string, x: number, y: number): { x: number; y: number } {
  if (!t) return { x, y };
  let outX = x, outY = y;
  svgpath(`M ${x} ${y}`).transform(t).abs().iterate((seg) => {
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
  const inline = stop.attributes.style ?? '';
  for (const pair of inline.split(';')) {
    const [k, v] = pair.split(':').map((s) => s.trim());
    if (k === key && v) return v;
  }
  return stop.attributes[key] ?? fallback;
}

function parseStops(node: INode, elementOpacity: number): ColorStop[] {
  const stops: ColorStop[] = [];
  for (const child of node.children ?? []) {
    if (child.name !== 'stop') continue;
    const offsetRaw = readStopAttr(child, 'offset', '0');
    const offset = offsetRaw.endsWith('%') ? parseFloat(offsetRaw) / 100 : parseFloat(offsetRaw);
    const colorStr = readStopAttr(child, 'stop-color', 'black');
    const stopOpacity = parseFloat(readStopAttr(child, 'stop-opacity', '1'));
    const rgba = cssToRgba(colorStr);
    if (!rgba) continue;
    stops.push({
      position: Math.max(0, Math.min(1, offset)),
      color: { ...rgba, a: rgba.a * (Number.isFinite(stopOpacity) ? stopOpacity : 1) * elementOpacity },
    });
  }
  return stops;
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
  const x2 = num(node.attributes.x2, gradientUnits === 'objectBoundingBox' ? 1 : 0);
  const y2 = num(node.attributes.y2, 0);

  // Convert to absolute user space coords for angle math.
  let p1x = x1;
  let p1y = y1;
  let p2x = x2;
  let p2y = y2;
  if (gradientUnits === 'objectBoundingBox') {
    p1x *= elementBox.width;
    p1y *= elementBox.height;
    p2x *= elementBox.width;
    p2y *= elementBox.height;
  }

  const gradTransform = node.attributes.gradientTransform ?? '';
  const p1 = applyTransformToPoint(gradTransform, p1x, p1y);
  const p2 = applyTransformToPoint(gradTransform, p2x, p2y);
  const angleRad = Math.atan2(p2.y - p1.y, p2.x - p1.x);
  const angle = (angleRad * 180) / Math.PI;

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
  const cx = num(node.attributes.cx, gradientUnits === 'objectBoundingBox' ? 0.5 : elementBox.width / 2);
  const cy = num(node.attributes.cy, gradientUnits === 'objectBoundingBox' ? 0.5 : elementBox.height / 2);
  const r = num(node.attributes.r, gradientUnits === 'objectBoundingBox' ? 0.5 : Math.min(elementBox.width, elementBox.height) / 2);

  // Normalize to 0-1 against element bounds (engine RadialGradientPaint expects normalized).
  let centerX = cx;
  let centerY = cy;
  let radiusX = r;
  let radiusY = r;
  if (gradientUnits === 'userSpaceOnUse') {
    const gradTransform = node.attributes.gradientTransform ?? '';
    const transformed = applyTransformToPoint(gradTransform, cx, cy);
    centerX = elementBox.width === 0 ? 0.5 : transformed.x / elementBox.width;
    centerY = elementBox.height === 0 ? 0.5 : transformed.y / elementBox.height;
    radiusX = elementBox.width === 0 ? 0.5 : r / elementBox.width;
    radiusY = elementBox.height === 0 ? 0.5 : r / elementBox.height;
  }

  const stops = parseStops(node, elementOpacity);
  if (stops.length === 0) return undefined;

  return { type: 'radial-gradient', stops, center: { x: centerX, y: centerY }, radius: { x: radiusX, y: radiusY } };
}
