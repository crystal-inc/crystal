import type { SubPath } from '@repo/engine/nodes';

/**
 * The two-part Crystal mark as a contour: the arc and the dot, each a closed run of cubic
 * vertices with handles relative to their anchor. ONE statement of the shape: `CrystalMark`
 * draws its SVG from it and the canvas draws its empty-page mark from it.
 *
 * Coordinates are in the mark's own units — the shape spans about 0..388 × 0..386 — inside the
 * `CRYSTAL_MARK_VIEW_BOX`, which pads it by 32 on each side for the outlined variant's stroke.
 */
export const CRYSTAL_MARK_VIEW_BOX = { x: -32, y: -32, width: 452, height: 450 } as const;

const v = (
  x: number,
  y: number,
  handleIn: { x: number; y: number } | null,
  handleOut: { x: number; y: number } | null,
): SubPath['vertices'][number] => ({
  x,
  y,
  handleIn,
  handleOut,
  vertexType: 'disconnected',
});

export const CRYSTAL_MARK_CONTOUR: readonly SubPath[] = [
  {
    closed: true,
    vertices: [
      v(189.553, 0.3652, { x: -17.14, y: 1.707 }, { x: 34.48, y: -3.882 }),
      v(257.513, 58.1597, { x: -3.04, y: -34.093 }, { x: 1.285, y: 16.15 }),
      v(243.078, 102.623, { x: 10.525, y: -12.315 }, { x: -16.955, y: 20.209 }),
      v(183.158, 125.987, { x: 24.2, y: -0.617 }, { x: -13.61, y: 0.347 }),
      v(141.758, 148.665, { x: 8.265, y: -10.634 }, { x: -10.565, y: 13.599 }),
      v(126.843, 199.666, { x: -2.105, y: -17.4 }, { x: 1.81, y: 26.803 }),
      v(177.353, 259.216, { x: -27.55, y: -4.394 }, { x: 22.6, y: 3.605 }),
      v(234.343, 274.557, { x: -20.685, y: -16.855 }, { x: 13.65, y: 11.222 }),
      v(258.163, 319.608, { x: -1.59, y: -17.601 }, { x: 2.97, y: 32.274 }),
      v(201.508, 385.647, { x: 31.83, y: -2.74 }, { x: -26.39, y: 1.863 }),
      v(140.528, 353.543, { x: 13.5, y: 23.431 }, { x: -4.305, y: -7.471 }),
      v(129.193, 328.44, { x: 4.87, y: 8.636 }, { x: -9.655, y: -17.472 }),
      v(92.0579, 282.009, { x: 14.925, y: 13.257 }, { x: -12.04, y: -10.459 }),
      v(52.3629, 255.667, { x: 14.315, y: 7.029 }, { x: -11.375, y: -5.521 }),
      v(23.2129, 240.508, { x: 10.18, y: 8.177 }, { x: -13.01, y: -10.303 }),
      v(0.2929, 198.552, { x: 1.64, y: 16.512 }, { x: -0.985, y: -9.87 }),
      v(4.4229, 171.43, { x: -3.585, y: 9.195 }, { x: 11.34, y: -29.086 }),
      v(60.4179, 126.455, { x: -24.15, y: 13.376 }, { x: 15.705, y: -8.7 }),
      v(106.888, 90.0417, { x: -11.745, y: 13.341 }, { x: 7.17, y: -8.149 }),
      v(130.078, 57.3922, { x: -4.375, y: 9.577 }, { x: 5.845, y: -12.778 }),
      v(147.053, 22.2152, { x: -9.85, y: 11.451 }, { x: 11.355, y: -13.199 }),
    ],
  },
  {
    closed: true,
    vertices: [
      v(318.663, 130.937, { x: -34.46, y: 3.612 }, { x: 34.5, y: -3.617 }),
      v(387.648, 186.876, { x: -3.59, y: -34.504 }, { x: 3.585, y: 34.503 }),
      v(331.648, 255.811, { x: 34.51, y: -3.559 }, { x: -34.465, y: 3.555 }),
      v(262.773, 199.861, { x: 3.585, y: 34.463 }, { x: -3.585, y: -34.463 }),
    ],
  },
];

const n = (value: number) => Number(value.toFixed(4)).toString();

/** The contour as SVG path data, one `M … C … Z` run per subpath. */
export function crystalMarkPathData(subPath: SubPath): string {
  const [first, ...rest] = subPath.vertices;
  if (!first) return '';
  const segments: string[] = [`M${n(first.x)} ${n(first.y)}`];
  const ring = subPath.closed ? [...rest, first] : rest;
  let previous = first;
  for (const vertex of ring) {
    const out = previous.handleOut ?? { x: 0, y: 0 };
    const into = vertex.handleIn ?? { x: 0, y: 0 };
    segments.push(
      `C${n(previous.x + out.x)} ${n(previous.y + out.y)} ${n(vertex.x + into.x)} ${n(vertex.y + into.y)} ${n(vertex.x)} ${n(vertex.y)}`,
    );
    previous = vertex;
  }
  return `${segments.join('')}${subPath.closed ? 'Z' : ''}`;
}
