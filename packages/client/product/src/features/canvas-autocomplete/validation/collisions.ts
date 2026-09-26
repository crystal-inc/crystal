import type { CrystalNode } from '@repo/crystal-format';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export function boxOf(node: CrystalNode): Box {
  return { x: num(node.attrs.x), y: num(node.attrs.y), w: num(node.attrs.w), h: num(node.attrs.h) };
}

/** Strict interior overlap; shared edges are a layout, not a collision. */
export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
