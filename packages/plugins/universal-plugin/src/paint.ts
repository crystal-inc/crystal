export type Hex = string;
export interface Point { x: number; y: number }

export class InvalidPaintError extends Error {
  constructor(msg: string) { super(msg); this.name = 'InvalidPaintError'; }
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
export const isValidHex = (s: string): boolean => HEX.test(s);
const assertHex = (s: string): void => { if (!isValidHex(s)) throw new InvalidPaintError(`invalid hex color: "${s}"`); };

export interface Solid { type: 'solid'; color: Hex; opacity?: number }
export interface Stop { color: Hex; position: number }
/**
 * An optional 2×3 affine gradient transform, row-major
 * `[m00, m01, m02, m10, m11, m12]`, mapping the node's box space → gradient-unit
 * space (the SAME convention as glaze's engine `GradientTransform` and Figma's
 * `gradientTransform`: `u(x, y) = m00·x + m01·y + m02`). Absent = axis-aligned
 * (identity), so a transform-less gradient is unchanged. Carries rotation AND
 * shear — the axis-only `angle` cannot express shear, so a bearing transform is
 * the faithful path and `angle` becomes a derived fallback.
 */
export type GradientTransform = [number, number, number, number, number, number];
export interface LinearGradient { type: 'linear-gradient'; angle: number; stops: Stop[]; opacity?: number; transform?: GradientTransform }
export interface RadialGradient { type: 'radial-gradient'; center: Point; radius: Point; stops: Stop[]; opacity?: number; transform?: GradientTransform }
export type Paint = Solid | LinearGradient | RadialGradient;

const clampStops = (stops: Stop[]): Stop[] => {
  if (stops.length === 0) throw new InvalidPaintError('gradient requires at least one stop');
  return stops.map((s) => {
    assertHex(s.color);
    return { color: s.color, position: Math.min(1, Math.max(0, s.position)) };
  });
};

export function solid(color: Hex, opacity?: number): Solid {
  assertHex(color);
  return opacity === undefined ? { type: 'solid', color } : { type: 'solid', color, opacity };
}
export function linearGradient(o: { angle: number; stops: Stop[]; opacity?: number; transform?: GradientTransform }): LinearGradient {
  const g: LinearGradient = { type: 'linear-gradient', angle: o.angle, stops: clampStops(o.stops) };
  if (o.opacity !== undefined) g.opacity = o.opacity;
  if (o.transform) g.transform = [...o.transform];
  return g;
}
export function radialGradient(o: { center?: Point; radius?: Point; stops: Stop[]; opacity?: number; transform?: GradientTransform }): RadialGradient {
  const g: RadialGradient = {
    type: 'radial-gradient',
    center: o.center ? { ...o.center } : { x: 0.5, y: 0.5 },
    radius: o.radius ? { ...o.radius } : { x: 0.5, y: 0.5 },
    stops: clampStops(o.stops),
  };
  if (o.opacity !== undefined) g.opacity = o.opacity;
  if (o.transform) g.transform = [...o.transform];
  return g;
}
