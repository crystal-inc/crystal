import { describe, it, expect, vi } from 'vitest';
import { convertArrowheads } from '@/features/figma-import/convertArrowheads';
import { convertImageCropTile } from '@/features/figma-import/convertPaint';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';

/**
 * First-principles fidelity audit of the `.fig` importer's never-silent
 * contract. Each `it.fails` below encodes the CORRECT (first-principles)
 * behavior for an input that today loses fidelity SILENTLY — the assertion
 * throws against the current buggy output, so `it.fails` reports green while the
 * bug stands and will flip RED (alerting a maintainer) the moment the source is
 * fixed. The web-import converter already warns on the equivalent cases
 * (`convertWebLayers.test.ts`), so these are genuine .fig-side gaps, not
 * intended silence.
 */

function tn(
  type: string,
  name: string,
  overrides: Partial<FigmaTreeNode['node']> = {},
  children: FigmaTreeNode[] = [],
): FigmaTreeNode {
  return {
    type,
    node: {
      name,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      size: { x: 24, y: 24 },
      ...overrides,
    } as FigmaTreeNode['node'],
    children,
  };
}

function warningsFor(nodes: FigmaTreeNode[], blobs = [], zip = new Map()) {
  const c = createWarningCollector();
  convertFigmaTree(nodes, blobs, zip, new Map(), c.push);
  return c.warnings;
}

// ── MASKED-BUG #1: unknown arrowhead variant silently becomes 'none' ──────────
// convertArrowheads.mapOne maps any non-NONE, non-CIRCLE arrowhead it doesn't
// recognise to 'none' (convertArrowheads.ts:17). First principles: a Figma line
// with `endArrowhead: <some other/future variant>` HAS a visible terminal marker;
// the engine's generic `'arrow'` preserves "there is an arrowhead here", whereas
// `'none'` means "no arrowhead" — the marker VANISHES silently. The existing
// convertArrowheads.test.ts:37-46 asserts the silent 'none' AS INTENDED, masking
// the loss. Correct degrade target for an unrecognised (non-circle) terminal is
// the generic 'arrow'.
describe('never-silent gap — unknown arrowhead variant', () => {
  it.fails(
    // FIXME(fig-import,arrowheads): degrade an unknown non-NONE/non-CIRCLE variant
    // to the generic 'arrow' (an arrowhead is still present), not to 'none'.
    'degrades an unknown non-none, non-circle arrowhead to the generic "arrow" (not silent "none")',
    () => {
      expect(convertArrowheads({ endArrowhead: 'SOMETHING_NEW' } as never)).toEqual({
        startArrowhead: 'none',
        endArrowhead: 'arrow',
      });
    },
  );

  it.fails(
    // FIXME(fig-import,arrowheads): a line with an arrowhead on BOTH ends must keep
    // both — an unknown variant on one end currently drops that end to 'none'.
    'keeps both ends as arrowheads when one is a known variant and the other is unknown',
    () => {
      expect(
        convertArrowheads({ startArrowhead: 'ARROW_LINES', endArrowhead: 'SOMETHING_NEW' } as never),
      ).toEqual({ startArrowhead: 'arrow', endArrowhead: 'arrow' });
    },
  );
});

// ── MISSING #2: STAR/REGULAR_POLYGON/VECTOR with no decodable geometry ─────────
// mapNodeType routes STAR/REGULAR_POLYGON/VECTOR/boolean/arc-ellipse to 'path',
// then convertVectorPath returns geometrySource 'none' + empty subPaths when no
// blob/vectorData is present (convertPath.ts:52). processNode attaches that empty
// path with NO warning (convertNode.ts:565-574): a visible star becomes an
// invisible empty node, silently.
describe('never-silent gap — parametric shape with no decodable geometry', () => {
  it('produces an EMPTY path node today (documents the current, lossy output)', () => {
    const { nodes: out } = convertFigmaTree([tn('STAR', 'Star 1', {})], [], new Map(), new Map());
    const star = out.find((n) => n.name === 'Star 1');
    expect(star?.type).toBe('path');
    expect(star?.components.path?.subPaths).toHaveLength(0); // nothing renders
  });

  it.fails(
    // FIXME(fig-import,convertNode): when a STAR/REGULAR_POLYGON/VECTOR routes to a
    // path but convertVectorPath yields geometrySource 'none', push a warning —
    // the shape is gone and nothing surfaces it.
    'warns when a STAR flattens to an empty (invisible) path (currently silent)',
    () => {
      const warnings = warningsFor([tn('STAR', 'Star 1', {})]);
      expect(warnings.some((w) => /geometr|shape|vector|path|empty/i.test(w.reason))).toBe(true);
    },
  );
});

// ── MISSING #3: image node whose bytes are missing from the file ──────────────
// resolveImageSrc returns null when the paint's image hash/dataBlob resolves to
// no bytes (convertNode.ts:410); processNode then leaves the factory-default
// image component `{ src: '', fit: 'fill' }` in place with NO warning
// (convertNode.ts:555-560) — an empty broken-image box. web-import warns for the
// identical case ("Image asset missing", convertWebLayers.test.ts:361).
describe('never-silent gap — image node with missing bytes', () => {
  it('leaves an empty-src image node today (documents the current, lossy output)', () => {
    const { nodes } = convertFigmaTree(
      [tn('RECTANGLE', 'Broken', { fillPaints: [{ type: 'IMAGE', image: { hash: new Uint8Array([9]) } }] as never })],
      [],
      new Map(),
      new Map(),
    );
    const img = nodes.find((n) => n.name === 'Broken');
    expect(img?.type).toBe('image');
    expect(img?.components.image?.src).toBe(''); // no bytes → empty box
  });

  it.fails(
    // FIXME(fig-import,resolveImageSrc): surface a warning when an IMAGE paint's
    // bytes aren't in the zip/blob payload (mirror web-import's "Image asset missing").
    'warns when an image node references bytes absent from the file (currently silent)',
    () => {
      const warnings = warningsFor([
        tn('RECTANGLE', 'Broken', {
          fillPaints: [{ type: 'IMAGE', image: { hash: new Uint8Array([9]) } }] as never,
        }),
      ]);
      expect(warnings.some((w) => /image|asset|missing/i.test(`${w.feature} ${w.reason}`))).toBe(true);
    },
  );
});

// ── MISSING #4: frame/section with an image background fill + children ─────────
// A frame (or any has-children node) keeps its type, so its IMAGE fill can't be
// promoted to an image node — convertFills skips it SILENTLY (convertPaint.ts:109)
// and the frame ends up with `fills: []`, dropping the background image with no
// warning. web-import warns for the identical case ("Background image not
// imported", convertWebLayers.test.ts:301).
describe('never-silent gap — frame with an image background fill', () => {
  it('keeps the frame with empty fills today (documents the current, lossy output)', () => {
    const { nodes } = convertFigmaTree(
      [
        tn(
          'FRAME',
          'Hero',
          { fillPaints: [{ type: 'IMAGE', image: { hash: new Uint8Array([9]) } }] as never },
          [tn('TEXT', 'Cap', { textData: { characters: 'x' } })],
        ),
      ],
      [],
      new Map(),
      new Map(),
    );
    const hero = nodes.find((n) => n.name === 'Hero');
    expect(hero?.type).toBe('frame');
    expect(hero?.components.fills?.fills).toEqual([]); // image silently gone
    // The child survives — the has-children branch correctly wins over promotion.
    expect(nodes.find((n) => n.name === 'Cap')).toBeDefined();
  });

  it.fails(
    // FIXME(fig-import,convertNode): warn when a frame/section drops an image fill
    // it can't represent (mirror web-import's "Background image not imported").
    'warns when a frame drops its image background fill (currently silent)',
    () => {
      const warnings = warningsFor([
        tn(
          'FRAME',
          'Hero',
          { fillPaints: [{ type: 'IMAGE', image: { hash: new Uint8Array([9]) } }] as never },
          [tn('TEXT', 'Cap', { textData: { characters: 'x' } })],
        ),
      ]);
      expect(warnings.some((w) => /background|image/i.test(`${w.feature} ${w.reason}`))).toBe(true);
    },
  );
});

// ── PASSING coverage — image crop/tile never-silent paths (were untested) ─────
// convertImageCropTile DOES warn when a CROP mode has no transform and when a
// TILE mode has no positive scale; the never-silent behavior existed but had no
// test guarding it. These assert the warning independently of the code.
describe('convertImageCropTile — never-silent crop/tile fallbacks', () => {
  it('warns when a CROP image has no crop transform (sub-rect dropped)', () => {
    const push = vi.fn();
    expect(convertImageCropTile({ type: 'IMAGE' } as never, 'crop', push)).toEqual({});
    expect(push).toHaveBeenCalledWith('Image', expect.stringContaining('crop'));
  });

  it('warns when a TILE image has a non-positive tile scale (tiling dropped)', () => {
    const push = vi.fn();
    expect(convertImageCropTile({ type: 'IMAGE', scale: 0 } as never, 'tile', push)).toEqual({});
    expect(push).toHaveBeenCalledWith('Image', expect.stringContaining('tiling'));
  });

  it('does NOT warn on a clean crop (transform present)', () => {
    const push = vi.fn();
    convertImageCropTile(
      { type: 'IMAGE', transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 } } as never,
      'crop',
      push,
    );
    expect(push).not.toHaveBeenCalled();
  });
});
