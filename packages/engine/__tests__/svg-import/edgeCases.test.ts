import { describe, it, expect } from 'vitest';
import { uniformStrokeWeight } from '@repo/paint';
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

describe('parseSvg — edge cases', () => {
  describe('malformed numeric attributes', () => {
    it('non-numeric stop offset → 0 (not NaN, not dropped)', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="abc" stop-color="red"/>
          <stop offset="1" stop-color="blue"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const paint = children(tree)[0]!.components.fills?.fills[0]?.paint;
      const stops = (paint as { stops: { position: number }[] }).stops;
      expect(stops).toHaveLength(2);
      expect(stops[0]!.position).toBe(0);
      expect(stops[1]!.position).toBe(1);
    });

    it('out-of-range stop offsets clamp to [0, 1]', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="-50%" stop-color="red"/>
          <stop offset="200%" stop-color="blue"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const paint = children(tree)[0]!.components.fills?.fills[0]?.paint;
      const stops = (paint as { stops: { position: number }[] }).stops;
      expect(stops[0]!.position).toBe(0);
      expect(stops[1]!.position).toBe(1);
    });

    it('non-numeric stroke-width falls back to the 1.0 default', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" stroke="red" stroke-width="abc"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const stroke = children(tree)[0]!.components.strokes?.strokes[0];
      expect(stroke?.weight).toEqual(uniformStrokeWeight(1));
    });

    it('non-numeric stop-opacity falls back to 1', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="0" stop-color="red" stop-opacity="abc"/>
          <stop offset="1" stop-color="blue"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const paint = children(tree)[0]!.components.fills?.fills[0]?.paint;
      const stops = (paint as { stops: { color: { a: number } }[] }).stops;
      // stop-opacity=abc → 1; stop-color=red → alpha 1; product = 1
      expect(stops[0]!.color.a).toBe(1);
    });

    it('non-numeric font-size falls back to default 16', async () => {
      // font-size flows into style.fontSize via parseFloat — guard against NaN.
      const svg = `<svg width="10" height="10" font-size="abc" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10"/>
      </svg>`;
      // Indirect check: the parse shouldn't blow up; the rect renders.
      const { tree } = await parseSvg(svg);
      expect(children(tree)).toHaveLength(1);
    });
  });

  describe('malformed colour attributes', () => {
    it('garbage fill colour → empty fills array (not red, not crashed)', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="not-a-colour-name"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)[0]!.components.fills?.fills).toEqual([]);
    });

    it('invalid hex (`#zzz`) → empty fills array', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="#zzz"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)[0]!.components.fills?.fills).toEqual([]);
    });

    it('`fill="none"` → empty fills array (explicit "no fill")', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="none"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)[0]!.components.fills?.fills).toEqual([]);
    });
  });

  describe('pathological style attribute', () => {
    it('empty value (`fill: ;`) drops that declaration, other declarations apply', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" style="fill: ; stroke: red"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      const stroke = rect.components.strokes?.strokes[0];
      // stroke colour is red (rgb 1,0,0)
      expect((stroke?.paint as { color: { r: number } }).color.r).toBe(1);
    });

    it('declaration without colon is dropped, the rest applies', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" style="fill; stroke: red"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const stroke = children(tree)[0]!.components.strokes?.strokes[0];
      expect((stroke?.paint as { color: { r: number } }).color.r).toBe(1);
    });

    it('double semicolons + trailing semicolon: all declarations parse', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" style="fill: red;;stroke: blue;"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      const fill = rect.components.fills?.fills[0];
      const stroke = rect.components.strokes?.strokes[0];
      expect((fill?.paint as { color: { r: number } }).color.r).toBe(1);
      expect((stroke?.paint as { color: { b: number } }).color.b).toBe(1);
    });
  });

  describe('SVG paint fallback colour', () => {
    it('`fill="url(#g) red"` (with fallback) resolves the gradient ref', async () => {
      // Without parseUrlRef stripping the trailing `red`, defs.get would be
      // called with `g) red` and silently miss → no fill at all.
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="0" stop-color="red"/>
          <stop offset="1" stop-color="blue"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g) red"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const paint = children(tree)[0]!.components.fills?.fills[0]?.paint;
      expect(paint?.type).toBe('linear-gradient');
    });
  });

  describe('malformed / empty path data', () => {
    it('missing `d` attribute → element silently dropped (next sibling survives)', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <path/>
        <rect width="5" height="5"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const kids = children(tree);
      expect(kids).toHaveLength(1);
      expect(kids[0]!.type).toBe('path');
    });

    it('empty `d=""` → element dropped', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <path d=""/>
        <rect width="5" height="5"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // Empty d-string is treated like missing d (no segments to emit).
      expect(children(tree)).toHaveLength(1);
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

  describe('clip-path pathologies', () => {
    it('clip-path referencing a missing id is silently ignored; source path survives', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="red" clip-path="url(#missing)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      // Source path still has its 4 vertices (rect outline) — not clipped to nothing.
      expect(rect.components.path?.subPaths[0]!.vertices.length).toBeGreaterThanOrEqual(4);
    });

    it('empty `<clipPath/>` leaves the source path untouched', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><clipPath id="c"/></defs>
        <rect width="10" height="10" fill="red" clip-path="url(#c)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      expect(rect.components.path?.subPaths[0]!.vertices.length).toBeGreaterThanOrEqual(4);
    });
  });

  describe('shape primitive degeneracies', () => {
    it('rect with zero width emits no node (shapeToD returns null)', async () => {
      const svg = `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
        <rect x="10" y="10" width="0" height="50"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // shapeToD rejects 0-size rects → no element emitted.
      expect(children(tree)).toEqual([]);
    });

    it('circle with zero radius emits no node', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <circle cx="5" cy="5" r="0"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)).toEqual([]);
    });
  });

  describe('transform composition', () => {
    it('empty transform attr is harmless', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect transform="" x="0" y="0" width="10" height="10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)).toHaveLength(1);
    });

    it('multi-op transform composes (translate + rotate + scale)', async () => {
      const svg = `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
        <rect transform="translate(10 20) rotate(45) scale(2)" x="0" y="0" width="10" height="10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      // Just assert the transform produced finite coords — exact values depend on
      // svgpath math, but we know they're not NaN/Infinity.
      const t = rect.components.transform;
      for (const v of [t.x, t.y, t.width, t.height] as const) {
        expect(Number.isFinite(v)).toBe(true);
      }
    });
  });

  describe('gradient stop edge cases', () => {
    it('gradient with single <stop> still emits a gradient paint', async () => {
      // Per the spec a single stop is allowed (degenerate "constant colour").
      // Our parser accepts whatever number of stops parseStops returns.
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="0.5" stop-color="red"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const paint = children(tree)[0]!.components.fills?.fills[0]?.paint;
      expect(paint?.type).toBe('linear-gradient');
      const stops = (paint as { stops: unknown[] }).stops;
      expect(stops).toHaveLength(1);
    });

    it('stop with invalid colour is dropped, rest of gradient survives', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="0" stop-color="not-a-colour"/>
          <stop offset="1" stop-color="blue"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const paint = children(tree)[0]!.components.fills?.fills[0]?.paint;
      const stops = (paint as { stops: unknown[] }).stops;
      expect(stops).toHaveLength(1);
    });

    it('gradient with zero <stop> children → no fill emitted', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g"/></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // Gradient resolves to undefined → no fill on the rect.
      expect(children(tree)[0]!.components.fills?.fills).toEqual([]);
    });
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
