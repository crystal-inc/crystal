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

  it('prefers width/height over viewBox for the outer frame size (matches Figma)', async () => {
    // The user-stated rendered size wins; viewBox defines the inner coordinate
    // system for content (handled separately by computeViewBoxTransform).
    const svg = `<svg width="800px" height="800px" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(800);
    expect(tree.components.transform.height).toBe(800);
  });

  it('falls back to viewBox when width/height are missing', async () => {
    const svg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(24);
    expect(tree.components.transform.height).toBe(24);
  });

  it('falls back to viewBox when width is a percentage (not meaningful for a static import)', async () => {
    const svg = `<svg width="100%" height="100%" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(24);
    expect(tree.components.transform.height).toBe(24);
  });

  it('scales path geometry from viewBox space into the frame size', async () => {
    // viewBox is 32×32, frame is 800×800 — every coord should be 25× larger.
    const svg = `<svg width="800" height="800" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 32 32"/></svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as { _children?: { components: { path: { subPaths: { vertices: { x: number; y: number }[] }[] } } }[] })._children![0]!;
    const verts = path.components.path.subPaths[0]!.vertices;
    expect(verts[0]).toMatchObject({ x: 0, y: 0 });
    expect(verts[1]).toMatchObject({ x: 800, y: 800 });
  });

  it('translates path geometry when viewBox has a non-zero origin', async () => {
    // Material Symbols style: viewBox starts at y=-960. Path point (0, -960)
    // in viewBox space maps to the top-left of the frame.
    const svg = `<svg width="24" height="24" viewBox="0 -960 960 960"><path d="M 0 -960 L 960 0"/></svg>`;
    const { tree } = await parseSvg(svg);
    const path = (tree as { _children?: { components: { path: { subPaths: { vertices: { x: number; y: number }[] }[] } } }[] })._children![0]!;
    const verts = path.components.path.subPaths[0]!.vertices;
    expect(verts[0]).toMatchObject({ x: 0, y: 0 });
    expect(verts[1]).toMatchObject({ x: 24, y: 24 });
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
