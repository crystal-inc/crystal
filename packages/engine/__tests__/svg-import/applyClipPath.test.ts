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
    const maxX = Math.max(...verts.map((v: any) => v.x));
    expect(maxX).toBeLessThanOrEqual(50);
  });
});
