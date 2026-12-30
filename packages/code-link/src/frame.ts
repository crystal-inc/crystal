// What a running program SHOWS, captured at the system boundary.
//
// A frame knows nothing about the framework or language that produced it. It
// is the rendered tree as the platform's compositor/layout engine holds it:
// boxes in screen space plus the paint properties the platform actually draws
// with. Every boundary (browser layout tree, Core Animation layer tree, Android
// RenderNodes, Skia display lists) can be lowered to this shape.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PaintValue = number | string;

export interface FrameNode {
  /** Structural address inside the frame (stable while structure is stable). */
  key: string;
  parent: string | null;
  /** Platform role: element tag, layer class, … — informational only. */
  role: string;
  box: Box;
  /** Rendered paint properties, already resolved (no variables, no cascade). */
  paint: Record<string, PaintValue>;
  /** Text the node itself draws, if any. */
  text?: string;
  /**
   * What it is given rather than what comes of it: sizes and spaces
   * (`css.height`) and the names other things know it by (`@href`).
   */
  stated?: Record<string, PaintValue>;
  /**
   * It has a border that is not one solid line all round: `paint.stroke` tells
   * of the top of it only. No observable, as the sides are none.
   */
  border?: 'uneven';
  /** Names of its style classes, for finding the rules that are for it. No observable: a name alone shows nothing. */
  classes?: string[];
}

export interface Frame {
  boundary: string;
  viewport: { w: number; h: number };
  nodes: FrameNode[];
  /** What went wrong while the program produced this frame, if anything. */
  errors?: string[];
}

/** Whether a property says where a box is or how large it came out. */
export const isBox = (prop: string): boolean =>
  ['x', 'y', 'w', 'h'].includes(prop);

/** Flatten a frame into scalar observables: `${key}|${prop}` → value. */
export function observables(frame: Frame): Map<string, PaintValue> {
  const out = new Map<string, PaintValue>();
  for (const n of frame.nodes) {
    out.set(`${n.key}|x`, n.box.x);
    out.set(`${n.key}|y`, n.box.y);
    out.set(`${n.key}|w`, n.box.w);
    out.set(`${n.key}|h`, n.box.h);
    for (const [p, v] of Object.entries({ ...n.paint, ...n.stated }))
      out.set(`${n.key}|${p}`, v);
    if (n.text !== undefined) out.set(`${n.key}|text`, n.text);
  }
  return out;
}

/** Observables that differ between two frames, those only one of them has included. */
export function differences(a: Frame, b: Frame): string[] {
  const [oa, ob] = [observables(a), observables(b)];
  return [...new Set([...oa.keys(), ...ob.keys()])].filter(
    (k) => oa.get(k) !== ob.get(k),
  );
}

/**
 * Whether a box is fully round before and after it changed size: a pill
 * (`999px`) or an ellipse (`50%`), whose radius is half of its sides then.
 */
export function staysRound(
  before: Pick<FrameNode, 'box' | 'paint'>,
  after: Pick<FrameNode, 'box' | 'paint'>,
): boolean {
  const round = ({ box, paint: { radius } }: typeof before) => {
    const half = (value: number, side: number) =>
      Math.abs(value - side / 2) < 0.05;
    if (typeof radius === 'number') return half(radius, Math.min(box.w, box.h));
    return (radius ?? '').split(' ').every((corner) => {
      const [x = NaN, y = x] = corner.split('/').map(Number);
      return half(x, box.w) && half(y, box.h);
    });
  };
  return round(before) && round(after);
}

export function structureSignature(frame: Frame): string {
  return frame.nodes.map((n) => `${n.key}:${n.role}`).join(',');
}
