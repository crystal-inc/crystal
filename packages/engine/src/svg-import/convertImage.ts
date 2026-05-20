import type { INode } from 'svgson';
import { createNode } from '../nodes/factory';
import type { BaseNode } from '../nodes/types';

function num(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Convert an SVG <image> element to an engine image node. Requires
 * an href and positive width/height; returns null otherwise.
 */
export function convertImageElement(node: INode): BaseNode | null {
  const href = node.attributes.href ?? node.attributes['xlink:href'];
  if (!href) return null;
  const x = num(node.attributes.x, 0);
  const y = num(node.attributes.y, 0);
  const width = num(node.attributes.width, 0);
  const height = num(node.attributes.height, 0);
  if (width <= 0 || height <= 0) return null;
  return createNode('image', {
    transform: { x, y, width, height, rotation: 0 },
    image: { src: href, fit: 'fill' },
  });
}
