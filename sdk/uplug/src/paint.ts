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
export interface LinearGradient { type: 'linear-gradient'; angle: number; stops: Stop[]; opacity?: number }
export interface RadialGradient { type: 'radial-gradient'; center?: Point; radius?: Point; stops: Stop[]; opacity?: number }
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
export function linearGradient(o: { angle: number; stops: Stop[]; opacity?: number }): LinearGradient {
  const g: LinearGradient = { type: 'linear-gradient', angle: o.angle, stops: clampStops(o.stops) };
  if (o.opacity !== undefined) g.opacity = o.opacity;
  return g;
}
export function radialGradient(o: { center?: Point; radius?: Point; stops: Stop[]; opacity?: number }): RadialGradient {
  const g: RadialGradient = { type: 'radial-gradient', stops: clampStops(o.stops) };
  if (o.center) g.center = o.center;
  if (o.radius) g.radius = o.radius;
  if (o.opacity !== undefined) g.opacity = o.opacity;
  return g;
}
