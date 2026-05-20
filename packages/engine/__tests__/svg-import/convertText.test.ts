import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';

describe('text-without-font skip behavior', () => {
  it('skips <text> and reports when no font resolver is given', async () => {
    const svg = `<svg viewBox="0 0 200 50"><text x="10" y="30" font-size="20" font-family="Inter">Hi</text></svg>`;
    const { tree, skipReport } = await parseSvg(svg);
    expect(skipReport.skipped.some((s) => s.kind === 'text-without-font')).toBe(true);
    // Placeholder frame is still emitted (so the tree structure mirrors SVG)
    const placeholder = (tree as any)._children[0];
    expect(placeholder.type).toBe('frame');
    expect((placeholder as any)._children).toHaveLength(0);
  });

  it('skips <text> and reports when resolver returns null', async () => {
    const svg = `<svg viewBox="0 0 200 50"><text x="10" y="30" font-size="20" font-family="UnknownFont">Hi</text></svg>`;
    const { skipReport } = await parseSvg(svg, {
      fontResolver: async () => null,
    });
    expect(skipReport.skipped.some((s) => s.kind === 'text-without-font')).toBe(true);
  });
});
