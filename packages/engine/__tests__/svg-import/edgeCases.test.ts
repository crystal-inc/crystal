import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';
import type { BaseNode } from '../../src/nodes/types';

/**
 * Pathological / malformed SVG inputs. Tests here assert SPECIFIC
 * recovery behaviour (exact node counts, exact fallback values, exact
 * skip-report kinds) — not just "doesn't crash". A test that only
 * confirms "no throw" is toothless: the parser silently swallows
 * almost everything by design, so trivial "no throw" passes don't lock
 * in a contract.
 *
 * When new edge cases surface in real-world SVG, add a fixture here
 * with an explicit assertion about the produced tree / skip report.
 */

function children(tree: BaseNode): BaseNode[] {
  return (tree as { _children?: BaseNode[] })._children ?? [];
}

function gradientStops(node: BaseNode) {
  const paint = node.components.fills?.fills[0]?.paint;
  if (paint?.type !== 'linear-gradient')
    throw new Error('Expected a linear gradient');
  return paint.stops;
}

describe('parseSvg — edge cases', () => {
  it('keeps individual gradient offset and alpha fallbacks and the default stroke weight', async () => {
    const { tree } =
      await parseSvg(`<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bad-offset">
          <stop offset="abc" stop-color="red"/><stop offset="1" stop-color="blue"/>
        </linearGradient>
        <linearGradient id="clamped-offsets">
          <stop offset="-50%" stop-color="blue"/><stop offset="200%" stop-color="red"/>
        </linearGradient>
        <linearGradient id="bad-opacity">
          <stop offset="0" stop-color="#00ff00" stop-opacity="abc"/><stop offset="1" stop-color="blue"/>
        </linearGradient>
      </defs>
      <rect width="10" height="10" fill="url(#bad-offset)"/>
      <rect width="10" height="10" fill="url(#clamped-offsets)"/>
      <rect width="10" height="10" fill="url(#bad-opacity)"/>
      <rect width="10" height="10" stroke="red" stroke-width="abc"/>
    </svg>`);
    expect(children(tree)).toHaveLength(4);
    const [badOffset, clampedOffsets, badOpacity, outlined] = children(tree);
    expect(gradientStops(badOffset!).map(({ position }) => position)).toEqual([
      0, 1,
    ]);
    expect(
      gradientStops(clampedOffsets!).map(({ position }) => position),
    ).toEqual([0, 1]);
    expect(gradientStops(badOffset!)[0]?.color).toEqual({
      r: 1,
      g: 0,
      b: 0,
      a: 1,
    });
    expect(gradientStops(clampedOffsets!)[0]?.color).toEqual({
      r: 0,
      g: 0,
      b: 1,
      a: 1,
    });
    expect(gradientStops(badOpacity!)[0]?.color).toEqual({
      r: 0,
      g: 1,
      b: 0,
      a: 1,
    });
    expect(outlined!.components.strokes?.strokes[0]?.weight).toEqual(
      uniformValue(1),
    );
  });

  it('omits unsupported paint names and invalid hex without restoring an explicit no-fill', async () => {
    const { tree } =
      await parseSvg(`<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
      <rect width="10" height="10" fill="not-a-colour-name"/>
      <rect width="10" height="10" fill="#zzz"/>
      <rect width="10" height="10" fill="none"/>
    </svg>`);
    expect(
      children(tree).map((child) => child.components.fills?.fills),
    ).toEqual([[], [], []]);
  });

  it('keeps the neighboring declarations when inline style has empty values, missing colons or extra semicolons', async () => {
    const { tree } =
      await parseSvg(`<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
      <rect width="10" height="10" style="fill: ; stroke: red"/>
      <rect width="10" height="10" style="fill; stroke: #00ff00"/>
      <rect width="10" height="10" style="fill: red;;stroke: blue;"/>
    </svg>`);
    expect(children(tree)).toHaveLength(3);
    const [empty, missingColon, extraSeparators] = children(tree);
    expect(empty!.components.strokes?.strokes[0]?.paint).toMatchObject({
      type: 'solid',
      color: { r: 1, g: 0, b: 0 },
    });
    expect(missingColon!.components.strokes?.strokes[0]?.paint).toMatchObject({
      type: 'solid',
      color: { r: 0, g: 1, b: 0 },
    });
    expect(extraSeparators!.components.fills?.fills[0]?.paint).toMatchObject({
      type: 'solid',
      color: { r: 1, g: 0, b: 0 },
    });
    expect(
      extraSeparators!.components.strokes?.strokes[0]?.paint,
    ).toMatchObject({ type: 'solid', color: { r: 0, g: 0, b: 1 } });
  });

  it('drops empty and missing path data and zero-size primitives while keeping a valid sibling', async () => {
    const { tree } =
      await parseSvg(`<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
      <path/>
      <path d=""/>
      <rect x="10" y="10" width="0" height="50"/>
      <circle cx="5" cy="5" r="0"/>
      <rect width="5" height="5"/>
    </svg>`);
    expect(children(tree)).toHaveLength(1);
    expect(children(tree)[0]).toMatchObject({
      type: 'path',
      components: { transform: { x: 0, y: 0, width: 5, height: 5 } },
    });
  });

  describe('viewBox edge cases', () => {
    it('viewBox 0×0 is rejected at parse time — content stays in raw coords, no Infinity/NaN leaks', async () => {
      // Without the parseViewBox guard, `frameSize.width / viewBox.width`
      // would be Infinity → svgpath gets `scale(Infinity Infinity)` →
      // NaN coords downstream. The guard makes parseViewBox return null
      // for zero/negative dims, computeViewBoxTransform takes its empty
      // fast path, and the rect lands at its declared 10×10 size.
      const svg = `<svg width="100" height="100" viewBox="0 0 0 0" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const t = children(tree)[0]!.components.transform;
      expect(t.width).toBe(10);
      expect(t.height).toBe(10);
      expect(t.x).toBe(0);
      expect(t.y).toBe(0);
    });

    it('viewBox with negative dimensions is rejected (per spec — width/height must be > 0)', async () => {
      const svg = `<svg width="100" height="100" viewBox="0 0 -10 -10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const t = children(tree)[0]!.components.transform;
      // Same outcome as the 0×0 case: viewBox rejected, content in raw coords.
      expect(t.width).toBe(10);
      expect(t.height).toBe(10);
    });
  });

  describe('<use> chain pathologies', () => {
    it('self-reference reports use-broken-ref, no infinite loop', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <use id="self" href="#self"/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      const entry = skipReport.skipped.find((s) => s.kind === 'use-broken-ref');
      expect(entry?.count).toBeGreaterThan(0);
    });

    it('indirect circular use (A→B→A) terminates and reports', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <g id="a"><use href="#b"/></g>
          <g id="b"><use href="#a"/></g>
        </defs>
        <use href="#a"/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(true);
    });

    it('<use href=""> (empty fragment) → broken-ref entry', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <use href=""/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(true);
    });
  });

  describe('inline `<style>` block edge cases', () => {
    it('empty `<style></style>` emits no skip-report entries, no rules applied', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <style></style>
        <rect width="10" height="10" fill="red"/>
      </svg>`;
      const { tree, skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.filter((s) => s.kind === 'css-complex-selector')).toEqual([]);
      const fill = children(tree)[0]!.components.fills?.fills[0];
      expect((fill?.paint as { color: { r: number } }).color.r).toBe(1);
    });

    it('rule with no closing brace is dropped; rect uses presentation-attr fill', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <style>.a { fill: red</style>
        <rect class="a" width="10" height="10" fill="blue"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const fill = children(tree)[0]!.components.fills?.fills[0];
      // Rule dropped → presentation attr `fill="blue"` wins.
      expect((fill?.paint as { color: { b: number } }).color.b).toBe(1);
    });

    it('complex selectors land in skip report; simple rule on same sheet applies', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <style>
          .a > .b { fill: red; }
          .c { fill: blue; }
        </style>
        <rect class="c" width="10" height="10"/>
      </svg>`;
      const { tree, skipReport } = await parseSvg(svg);
      const complex = skipReport.skipped.find((s) => s.kind === 'css-complex-selector');
      expect(complex?.details).toContain('.a > .b');
      const fill = children(tree)[0]!.components.fills?.fills[0];
      expect((fill?.paint as { color: { b: number } }).color.b).toBe(1);
    });
  });

  describe('root + bizarre roots', () => {
    it('non-svg root throws', async () => {
      await expect(parseSvg('<div/>')).rejects.toThrow();
    });

    it('SVG with no children → empty frame, declared width/height preserved', async () => {
      const svg = `<svg width="50" height="50" xmlns="http://www.w3.org/2000/svg"/>`;
      const { tree } = await parseSvg(svg);
      expect(tree.type).toBe('frame');
      expect(tree.components.transform.width).toBe(50);
      expect(tree.components.transform.height).toBe(50);
      expect(children(tree)).toEqual([]);
    });

    it('nested <svg> falls through walker default → children walked, inner attrs ignored', async () => {
      // SVG spec allows nested <svg>. We don't honour the inner viewBox /
      // width / height — children just inline into the outer frame.
      const svg = `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
        <svg width="50" height="50">
          <rect width="10" height="10" fill="red"/>
        </svg>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const kids = children(tree);
      // The inner <svg> falls to walker's default; its children get walked
      // directly into the outer frame. So we expect 1 rect at top level.
      expect(kids).toHaveLength(1);
      expect(kids[0]!.type).toBe('path');
    });
  });

  describe('whitespace + XML wrappers', () => {
    it('SVG with BOM prefix parses', async () => {
      const svg = `\uFEFF<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)).toHaveLength(1);
    });

    it('SVG with XML prolog parses', async () => {
      const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)).toHaveLength(1);
    });
  });

  it('preserves both source paths when referenced clips are missing or empty', async () => {
    const { tree } =
      await parseSvg(`<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
      <defs><clipPath id="c"/></defs>
      <rect width="10" height="10" fill="red" clip-path="url(#missing)"/>
      <rect x="1" y="2" width="6" height="7" fill="red" clip-path="url(#c)"/>
    </svg>`);
    expect(children(tree)).toHaveLength(2);
    for (const rect of children(tree)) {
      expect(
        rect.components.path?.subPaths[0]?.vertices.length,
      ).toBeGreaterThanOrEqual(4);
    }
    const [missing, empty] = children(tree);
    expect(missing!.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    expect(empty!.components.transform).toMatchObject({
      x: 1,
      y: 2,
      width: 6,
      height: 7,
    });
  });

  it('keeps an empty transform inert while composing translate, rotate and scale for a sibling', async () => {
    const { tree } =
      await parseSvg(`<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
      <rect transform="" x="0" y="0" width="10" height="10"/>
      <rect transform="translate(10 20) rotate(45) scale(2)" x="0" y="0" width="10" height="10"/>
    </svg>`);
    expect(children(tree)).toHaveLength(2);
    const [inert, combined] = children(tree);
    expect(inert!.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    // SVG transforms are baked into the path before the node's pixel-snapped
    // write. The raw left edge is 10 − 10√2 and the raw extents are 20√2.
    expect(combined!.components.transform).toEqual({
      x: -4,
      y: 20,
      width: 28,
      height: 28,
      rotation: 0,
    });
  });

  it('keeps usable stops, omits empty gradients and resolves a URL with a fallback color', async () => {
    const { tree } =
      await parseSvg(`<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="single"><stop offset="0.5" stop-color="red"/></linearGradient>
        <linearGradient id="bad-color">
          <stop offset="0" stop-color="not-a-colour"/><stop offset="1" stop-color="blue"/>
        </linearGradient>
        <linearGradient id="empty"/>
        <linearGradient id="valid">
          <stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/>
        </linearGradient>
      </defs>
      <rect width="10" height="10" fill="url(#single)"/>
      <rect width="10" height="10" fill="url(#bad-color)"/>
      <rect width="10" height="10" fill="url(#empty)"/>
      <rect width="10" height="10" fill="url(#valid) red"/>
    </svg>`);
    expect(children(tree)).toHaveLength(4);
    const [single, badColor, empty, withFallback] = children(tree);
    expect(gradientStops(single!).map(({ position }) => position)).toEqual([
      0.5,
    ]);
    expect(gradientStops(badColor!).map(({ position }) => position)).toEqual([
      1,
    ]);
    expect(empty!.components.fills?.fills).toEqual([]);
    expect(
      gradientStops(withFallback!).map(({ position }) => position),
    ).toEqual([0, 1]);
  });

  describe('skipped element categories', () => {
    it('<mask>, <pattern>, <marker> each surface as their own skip kind', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <mask id="m"/>
        <pattern id="p"/>
        <marker id="r"/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      const kinds = new Set(skipReport.skipped.map((s) => s.kind));
      expect(kinds.has('mask')).toBe(true);
      expect(kinds.has('pattern')).toBe(true);
      expect(kinds.has('marker')).toBe(true);
    });

    it('all three SMIL animate elements collapse to a single `animate` skip kind', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10"/>
        <animate attributeName="x"/>
        <animateTransform attributeName="transform"/>
        <animateMotion path="M 0 0 L 10 10"/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      const animate = skipReport.skipped.find((s) => s.kind === 'animate');
      // Three elements collapse into one kind, count = 3.
      expect(animate?.count).toBe(3);
    });

    it('<text> imports as a native text node (no longer skipped)', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <text x="0" y="10">hello</text>
        <rect width="10" height="10"/>
      </svg>`;
      const { tree, skipReport } = await parseSvg(svg);
      // Plain text is now imported, not reported as an unsupported feature.
      expect(skipReport.skipped.some((s) => s.kind === 'text-feature')).toBe(false);
      // Both the text node and the rect survive.
      const kids = children(tree);
      expect(kids).toHaveLength(2);
      expect(kids.some((c) => c.type === 'text')).toBe(true);
      expect(kids.some((c) => c.type === 'path')).toBe(true);
    });
  });
});
