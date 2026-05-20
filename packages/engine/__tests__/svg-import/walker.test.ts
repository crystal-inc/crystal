import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';

describe('walker — paths', () => {
  it('emits one child path node per <path>', async () => {
    const svg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M 0 0 L 10 0 Z" />
      <path d="M 0 0 L 5 5 Z" />
    </svg>`;
    const { tree } = await parseSvg(svg);
    expect(tree.type).toBe('frame');
    expect((tree as any)._children).toHaveLength(2);
    expect((tree as any)._children[0].type).toBe('path');
  });

  it('produces empty children for empty SVG', async () => {
    const svg = `<svg viewBox="0 0 24 24"></svg>`;
    const { tree } = await parseSvg(svg);
    expect((tree as any)._children ?? []).toHaveLength(0);
  });
});
