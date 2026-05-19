import { createNode } from '../nodes/factory';
import type { BaseNode } from '../nodes/types';

const DEFAULT_SVG_SIZE = 100;

interface SvgRootAttrs {
  viewBox?: string;
  width?: string;
  height?: string;
}

/** Compute the root frame's width and height from SVG root attributes. */
export function resolveRootSize(attrs: SvgRootAttrs): { width: number; height: number } {
  if (attrs.viewBox) {
    const parts = attrs.viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      return { width: Math.max(1, parts[2]!), height: Math.max(1, parts[3]!) };
    }
  }
  const w = attrs.width !== undefined ? parseFloat(attrs.width) : NaN;
  const h = attrs.height !== undefined ? parseFloat(attrs.height) : NaN;
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return { width: w, height: h };
  }
  return { width: DEFAULT_SVG_SIZE, height: DEFAULT_SVG_SIZE };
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
