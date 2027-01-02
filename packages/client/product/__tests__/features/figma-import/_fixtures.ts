import type { FigmaTreeNode } from '@/features/figma-import/buildTree';

export function treeNode(
  type: string,
  name: string,
  overrides: Partial<FigmaTreeNode['node']> = {},
  children: FigmaTreeNode[] = [],
): FigmaTreeNode {
  return {
    type,
    node: {
      name,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      size: { x: 100, y: 100 },
      ...overrides,
    } as FigmaTreeNode['node'],
    children,
  };
}

type Line = readonly [from: number, to: number, ...handles: number[]];
/** A vector network, as the file stores what was drawn: points, the lines between
 *  them with their handles, and the areas that lines go around. */
export function network(
  points: readonly (readonly [x: number, y: number, style?: number])[],
  lines: readonly Line[],
  regions: readonly { nonzero: boolean; loops: number[][] }[] = [],
): Uint8Array {
  const words: ['u' | 'f', number][] = [];
  const u = (...values: number[]) =>
    values.forEach((value) => words.push(['u', value]));
  const f = (...values: number[]) =>
    values.forEach((value) => words.push(['f', value]));
  u(points.length, lines.length, regions.length);
  for (const [x, y, style = 0] of points) {
    u(style);
    f(x, y);
  }
  for (const [from, to, ax = 0, ay = 0, bx = 0, by = 0] of lines) {
    u(0, from);
    f(ax, ay);
    u(to);
    f(bx, by);
  }
  for (const { nonzero, loops } of regions) {
    u(nonzero ? 1 : 0, loops.length);
    for (const loop of loops) u(loop.length, ...loop);
  }
  const view = new DataView(new ArrayBuffer(words.length * 4));
  words.forEach(([kind, value], i) =>
    kind === 'u'
      ? view.setUint32(i * 4, value, true)
      : view.setFloat32(i * 4, value, true),
  );
  return new Uint8Array(view.buffer);
}
