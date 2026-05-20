import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';

describe('parseSvg', () => {
  it('returns an empty frame for a 100x100 empty SVG', async () => {
    const svg = `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree, skipReport } = await parseSvg(svg);

    expect(tree.type).toBe('frame');
    expect(tree.components.transform.width).toBe(100);
    expect(tree.components.transform.height).toBe(100);
    expect(skipReport.skipped).toEqual([]);
  });

  it('prefers viewBox over width/height for sizing', async () => {
    const svg = `<svg width="200" height="50" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(24);
    expect(tree.components.transform.height).toBe(24);
  });

  it('falls back to 100x100 default when neither viewBox nor width/height present', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(100);
    expect(tree.components.transform.height).toBe(100);
  });

  it('ignores malformed viewBox and falls back to width/height', async () => {
    const svg = `<svg viewBox="abc" width="50" height="60"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(50);
    expect(tree.components.transform.height).toBe(60);
  });

  it('ignores partial viewBox (wrong number of values) and falls back to width/height', async () => {
    const svg = `<svg viewBox="0 0" width="40" height="40"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(40);
    expect(tree.components.transform.height).toBe(40);
  });

  it('throws for non-SVG root element', async () => {
    // svgson validates that the root is <svg> before we get a chance to —
    // it throws "nothing to parse" for any non-svg root.
    await expect(parseSvg('<div/>')).rejects.toThrow();
  });
});
