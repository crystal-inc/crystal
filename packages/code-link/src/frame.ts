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
}

export interface Frame {
  boundary: string;
  viewport: { w: number; h: number };
  nodes: FrameNode[];
  /** What went wrong while the program produced this frame, if anything. */
  errors?: string[];
}

/** Flatten a frame into scalar observables: `${key}|${prop}` → value. */
export function observables(frame: Frame): Map<string, PaintValue> {
  const out = new Map<string, PaintValue>();
  for (const n of frame.nodes) {
    out.set(`${n.key}|x`, n.box.x);
    out.set(`${n.key}|y`, n.box.y);
    out.set(`${n.key}|w`, n.box.w);
    out.set(`${n.key}|h`, n.box.h);
    for (const [p, v] of Object.entries(n.paint)) out.set(`${n.key}|${p}`, v);
    if (n.text !== undefined) out.set(`${n.key}|text`, n.text);
  }
  return out;
}

export function structureSignature(frame: Frame): string {
  return frame.nodes.map((n) => `${n.key}:${n.role}`).join(',');
}
