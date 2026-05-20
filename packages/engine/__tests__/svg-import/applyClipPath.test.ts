import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';

describe('clipPath baking', () => {
  it('clips a rect to a smaller rect via booleanIntersect', async () => {
    const svg = `<svg viewBox="0 0 100 100">
      <defs>
        <clipPath id="c"><rect x="0" y="0" width="50" height="100"/></clipPath>
      </defs>
      <rect x="0" y="0" width="100" height="100" fill="red" clip-path="url(#c)"/>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const clipped = (tree as any)._children[0];
    const verts = clipped.components.path.subPaths[0].vertices;
    const xs = verts.map((v: any) => v.x);
    const ys = verts.map((v: any) => v.y);
    expect(Math.min(...xs)).toBeCloseTo(0, 1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(50);
    expect(Math.min(...ys)).toBeCloseTo(0, 1);
    expect(Math.max(...ys)).toBeCloseTo(100, 1);
  });

  it('produces empty geometry when clipPath does not intersect source', async () => {
    const svg = `<svg viewBox="0 0 200 200">
      <defs>
        <clipPath id="c"><rect x="150" y="150" width="50" height="50"/></clipPath>
      </defs>
      <rect x="0" y="0" width="100" height="100" fill="red" clip-path="url(#c)"/>
    </svg>`;
    const { tree } = await parseSvg(svg);
    const clipped = (tree as any)._children[0];
    // booleanIntersect of disjoint shapes produces an empty subPath list
    expect(clipped.components.path.subPaths).toHaveLength(0);
  });
});
