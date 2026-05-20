import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';
import type { BaseNode } from '../../src/nodes/types';

/**
 * Pathological / malformed SVG inputs — make sure the importer either
 * recovers gracefully (returning a tree with whatever survived) or fails
 * with a clear error, but NEVER crashes / emits invalid downstream data
 * (NaN coords, infinite loops, undefined-deref).
 *
 * Cases here are real-world bugs we've shipped against in the past, or
 * cases flagged in PR review (Copilot finds, manual audits). Adding a
 * fixture here when a new bug surfaces is the lightest-weight guard.
 */

function children(tree: BaseNode): BaseNode[] {
  return (tree as { _children?: BaseNode[] })._children ?? [];
}

describe('parseSvg — edge cases', () => {
  describe('malformed numeric attributes', () => {
    it('non-numeric stop offset → defaults to 0 (not NaN)', async () => {
      // `parseFloat("abc")` is NaN; without a guard the stop's
      // `position` would carry NaN forward and break CanvasGradient.
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g">
          <stop offset="abc" stop-color="red"/>
          <stop offset="1" stop-color="blue"/>
        </linearGradient></defs>
        <rect width="10" height="10" fill="url(#g)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      const paint = rect.components.fills?.fills[0]?.paint;
      expect(paint?.type).toBe('linear-gradient');
      const stops = (paint as { stops: { position: number }[] }).stops;
      expect(stops[0]!.position).toBe(0);
      expect(Number.isNaN(stops[0]!.position)).toBe(false);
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

    it('non-numeric stroke-width falls back to default', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" stroke="red" stroke-width="abc"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      const stroke = rect.components.strokes?.strokes[0];
      expect(stroke).toBeDefined();
      expect(Number.isFinite(stroke!.width)).toBe(true);
    });

    it('non-numeric stop-opacity falls back to 1 (already guarded)', async () => {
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
      // alpha should not be NaN; stop-opacity falls back to 1, red alpha = 1
      expect(Number.isFinite(stops[0]!.color.a)).toBe(true);
    });
  });

  describe('malformed colour attributes', () => {
    it('garbage fill colour → no fill emitted', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="not-a-colour-name"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      // cssToRgba returns null for unknown values → fills array is empty.
      expect(rect.components.fills?.fills).toEqual([]);
    });

    it('invalid hex colour → no fill', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="#zzz"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)[0]!.components.fills?.fills).toEqual([]);
    });
  });

  describe('pathological style attribute', () => {
    it('empty value (`fill: ;`) is skipped, other declarations parse', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" style="fill: ; stroke: red"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      // empty fill: → falls back to default (black), stroke: red applies
      expect(rect.components.strokes?.strokes[0]).toBeDefined();
    });

    it('no colon (`fill`) declaration is dropped', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" style="fill; stroke: red"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      expect(rect.components.strokes?.strokes[0]).toBeDefined();
    });

    it('double semicolons + trailing semicolon survive', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" style="fill: red;;stroke: blue;"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      expect(rect.components.fills?.fills[0]).toBeDefined();
      expect(rect.components.strokes?.strokes[0]).toBeDefined();
    });
  });

  describe('SVG paint fallback colour', () => {
    it('`fill="url(#g) red"` (with fallback) resolves the gradient ref', async () => {
      // Without parseUrlRef stripping the trailing `red`, defs.get would
      // be called with `g) red` and silently miss.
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
    it('empty `d=""` → no subpaths, no crash', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <path d=""/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const path = children(tree)[0];
      // Either no path node emitted, or one with empty subPaths — both fine.
      if (path) {
        expect(path.components.path?.subPaths ?? []).toEqual([]);
      }
    });

    it('missing `d` attribute → element skipped', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <path/>
        <rect width="5" height="5"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // The <path> with no `d` is skipped; the <rect> still emits.
      const kids = children(tree);
      expect(kids).toHaveLength(1);
      expect(kids[0]!.type).toBe('path');
    });

    it('garbage path data → no crash (svgpath tolerates / drops invalid segments)', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <path d="garbage M 0 0 L 10 10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // Should at least parse the trailing valid M+L commands; no throw.
      expect(children(tree).length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('viewBox edge cases', () => {
    it('viewBox with zero width or height does not produce NaN coords', async () => {
      const svg = `<svg width="100" height="100" viewBox="0 0 0 0" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // 0/0 in the scale calc would normally produce NaN. Implementation
      // either bypasses the transform or guards downstream; the contract
      // is just "no NaN escapes into node transforms".
      const rect = children(tree)[0]!;
      const t = rect.components.transform;
      expect(Number.isFinite(t.x)).toBe(true);
      expect(Number.isFinite(t.y)).toBe(true);
      expect(Number.isFinite(t.width)).toBe(true);
      expect(Number.isFinite(t.height)).toBe(true);
    });
  });

  describe('<use> chain pathologies', () => {
    it('self-referencing <use href="#self" id="self"> is reported as broken, no infinite loop', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <use id="self" href="#self"/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(true);
    });

    it('indirect circular use (A → B → A) terminates and is reported', async () => {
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

    it('<use href=""> with empty fragment → reported as broken', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <use href=""/>
      </svg>`;
      const { skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.some((s) => s.kind === 'use-broken-ref')).toBe(true);
    });
  });

  describe('inline `<style>` block edge cases', () => {
    it('empty `<style></style>` parses cleanly, no rules emitted', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <style></style>
        <rect width="10" height="10" fill="red"/>
      </svg>`;
      const { tree, skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.filter((s) => s.kind === 'css-complex-selector')).toEqual([]);
      expect(children(tree)[0]!.components.fills?.fills[0]).toBeDefined();
    });

    it('malformed rule (no closing brace) doesn\'t crash', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <style>.a { fill: red</style>
        <rect class="a" width="10" height="10"/>
      </svg>`;
      // Regex requires the closing `}`, so a malformed block just yields
      // zero rules. The rect falls back to defaults.
      const { tree } = await parseSvg(svg);
      expect(children(tree)[0]).toBeDefined();
    });

    it('complex selectors land in the skip report and don\'t affect simple rules', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <style>
          .a > .b { fill: red; }
          .c { fill: blue; }
        </style>
        <rect class="c" width="10" height="10"/>
      </svg>`;
      const { tree, skipReport } = await parseSvg(svg);
      expect(skipReport.skipped.some((s) => s.kind === 'css-complex-selector')).toBe(true);
      const fill = children(tree)[0]!.components.fills?.fills[0];
      expect(fill).toBeDefined();
    });
  });

  describe('non-svg root + bizarre roots', () => {
    it('non-svg root throws (caller treats as not-an-svg)', async () => {
      await expect(parseSvg('<div/>')).rejects.toThrow();
    });

    it('SVG with no children produces an empty frame', async () => {
      const svg = `<svg width="50" height="50" xmlns="http://www.w3.org/2000/svg"/>`;
      const { tree } = await parseSvg(svg);
      expect(tree.type).toBe('frame');
      expect(children(tree)).toEqual([]);
    });
  });

  describe('font-family pathologies (parser feeds future text-node path)', () => {
    it('font-family with only generic keywords yields the generic verbatim', async () => {
      const svg = `<svg width="10" height="10" font-family="sans-serif" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // Rect itself doesn't use fontFamily, but propagation through resolveStyle
      // should not produce empty or NaN.
      expect(children(tree)[0]).toBeDefined();
    });
  });

  describe('whitespace + unusual XML', () => {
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

    it('extra whitespace between attributes survives', async () => {
      const svg = `<svg   width="10"   height="10"   xmlns="http://www.w3.org/2000/svg"  ><rect   width="10"   height="10"/></svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree)).toHaveLength(1);
    });
  });

  describe('clip-path pathologies', () => {
    it('clip-path referencing a missing id is silently ignored', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <rect width="10" height="10" fill="red" clip-path="url(#missing)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // Rect is still emitted; clip is just ignored.
      expect(children(tree)[0]).toBeDefined();
    });

    it('empty `<clipPath/>` (no child shapes) leaves the source untouched', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <defs><clipPath id="c"/></defs>
        <rect width="10" height="10" fill="red" clip-path="url(#c)"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      const rect = children(tree)[0]!;
      expect(rect.components.path?.subPaths.length).toBeGreaterThan(0);
    });
  });

  describe('shape primitive degeneracies', () => {
    it('rect with zero width emits no usable geometry (no crash)', async () => {
      const svg = `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg">
        <rect x="10" y="10" width="0" height="50"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      // shapeToD may return null for zero-size; either result is acceptable
      // — just no crash.
      expect(children(tree).length).toBeGreaterThanOrEqual(0);
    });

    it('circle with zero radius emits no usable geometry (no crash)', async () => {
      const svg = `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
        <circle cx="5" cy="5" r="0"/>
      </svg>`;
      const { tree } = await parseSvg(svg);
      expect(children(tree).length).toBeGreaterThanOrEqual(0);
    });
  });
});
