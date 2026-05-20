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

describe('walker — primitives', () => {
  it('emits a path node for <rect>', async () => {
    const svg = `<svg viewBox="0 0 100 100"><rect x="0" y="0" width="10" height="10"/></svg>`;
    const { tree } = await parseSvg(svg);
    const children = (tree as any)._children;
    expect(children).toHaveLength(1);
    expect(children[0].type).toBe('path');
  });

  it('emits a path node for <circle>', async () => {
    const svg = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="10"/></svg>`;
    const { tree } = await parseSvg(svg);
    expect((tree as any)._children).toHaveLength(1);
  });
});
