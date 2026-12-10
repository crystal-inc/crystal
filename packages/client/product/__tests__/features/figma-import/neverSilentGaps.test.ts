import { describe, it, expect, vi } from 'vitest';
import { convertEndpoints } from '@/features/figma-import/convertEndpoints';
import { convertImageCropTile } from '@/features/figma-import/convertPaint';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';

/**
 * First-principles fidelity audit of the `.fig` importer's never-silent
 * contract. The web-import converter already warns on equivalent cases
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

// ── RESOLVED #1: unknown arrowhead variant is no longer a SILENT loss ─────────
// The engine already collapses every recognised arrow-family shape (triangle /
// diamond / …) to the generic 'arrow', so an UNRECOGNISED non-NONE endpoint
// degrades the SAME way — it keeps a visible arrow (the source drew a marker;
// only the exact shape is unmodellable) rather than vanishing to 'none'. The
// shape approximation is SURFACED as an 'Arrowhead' warning. Dropping to 'none'
// would silently delete a marker the source actually had.
describe('never-silent gap — unknown arrowhead variant (resolved: degrades + warns)', () => {
  it('degrades the unknown endpoint to a generic arrow (marker kept, not silently dropped)', () => {
    expect(
      convertEndpoints({
        startArrowhead: 'ARROW_LINES',
        endArrowhead: 'SOMETHING_NEW',
      } as never),
    ).toEqual({ start: 'arrow', end: 'arrow' });
  });

  it('warns when a line drops an unrecognised endpoint style (was silent)', () => {
    const warnings = warningsFor([
      tn('LINE', 'Arrow', {
        size: { x: 100, y: 0 },
        startArrowhead: 'ARROW_LINES',
        endArrowhead: 'SOMETHING_NEW',
      } as never),
    ]);
    expect(
      warnings.some(
        (w) => w.feature === 'Arrowhead' && /SOMETHING_NEW/.test(w.reason),
      ),
    ).toBe(true);
  });
});

// ── RESOLVED #2: STAR/REGULAR_POLYGON/VECTOR with no decodable geometry ─────
// mapNodeType routes STAR/REGULAR_POLYGON/VECTOR/boolean/arc-ellipse to 'path',
// then convertVectorPath returns geometrySource 'none' + empty subPaths when no
// blob/vectorData is present. The importer preserves that lossy output but now
// surfaces a warning.
describe('never-silent gap — parametric shape with no decodable geometry', () => {
  it('preserves the lossy empty-path fallback', () => {
    const { nodes: out } = convertFigmaTree(
      [tn('STAR', 'Star 1', {})],
      [],
      new Map(),
      new Map(),
    );
    const star = out.find((n) => n.name === 'Star 1');
    expect(star?.type).toBe('path');
    expect(star?.components.path?.subPaths).toHaveLength(0); // nothing renders
  });

  it('warns when a STAR flattens to an empty (invisible) path', () => {
    const warnings = warningsFor([tn('STAR', 'Star 1', {})]);
    expect(
      warnings.some((w) => /geometr|shape|vector|path|empty/i.test(w.reason)),
    ).toBe(true);
  });
});

// ── RESOLVED #3: image node whose bytes are missing from the file ───────────
// resolveImageSrc returns null when the paint's image hash/dataBlob resolves to
// no bytes (convertNode.ts:410); processNode then leaves the factory-default
// image component `{ src: '', fit: 'fill' }` in place with NO warning
// (convertNode.ts:555-560) — an empty broken-image box. web-import warns for the
// identical case ("Image asset missing", convertWebLayers.test.ts:361).
describe('never-silent gap — image node with missing bytes', () => {
  it('preserves the empty-src fallback when image bytes are unavailable', () => {
    const { nodes } = convertFigmaTree(
      [
        tn('RECTANGLE', 'Broken', {
          fillPaints: [
            { type: 'IMAGE', image: { hash: new Uint8Array([9]) } },
          ] as never,
        }),
      ],
      [],
      new Map(),
      new Map(),
    );
    const img = nodes.find((n) => n.name === 'Broken');
    expect(img?.type).toBe('image');
    expect(img?.components.image?.src).toBe(''); // no bytes → empty box
  });

  it(
    // RESOLVED (fig-import,resolveImageSrc): a warning is surfaced when an IMAGE
    // paint's bytes aren't in the zip/blob payload (mirrors web-import's "Image
    // asset missing"). The node still imports as an empty image box (above).
    'warns when an image node references bytes absent from the file (was silent)',
    () => {
      const warnings = warningsFor([
        tn('RECTANGLE', 'Broken', {
          fillPaints: [
            { type: 'IMAGE', image: { hash: new Uint8Array([9]) } },
          ] as never,
        }),
      ]);
      expect(
        warnings.some((w) =>
          /image|asset|missing/i.test(`${w.feature} ${w.reason}`),
        ),
      ).toBe(true);
    },
  );
});

// ── RESOLVED #4: frame/section with an image background fill + children ───────
// A frame (or any has-children node) keeps its type, so its IMAGE fill can't be
// promoted to an image node. The frame remains structurally intact with an
// empty fill list, and the importer now warns about the dropped background.
describe('never-silent gap — frame with an image background fill', () => {
  it('keeps the frame and children while using the empty-fill fallback', () => {
    const { nodes } = convertFigmaTree(
      [
        tn(
          'FRAME',
          'Hero',
          {
            fillPaints: [
              { type: 'IMAGE', image: { hash: new Uint8Array([9]) } },
            ] as never,
          },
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

  it('warns when a frame drops its image background fill', () => {
    const warnings = warningsFor([
      tn(
        'FRAME',
        'Hero',
        {
          fillPaints: [
            { type: 'IMAGE', image: { hash: new Uint8Array([9]) } },
          ] as never,
        },
        [tn('TEXT', 'Cap', { textData: { characters: 'x' } })],
      ),
    ]);
    expect(
      warnings.some((w) =>
        /background|image/i.test(`${w.feature} ${w.reason}`),
      ),
    ).toBe(true);
  });
});

// ── PASSING coverage — image crop/tile never-silent paths (were untested) ─────
// convertImageCropTile DOES warn when a CROP mode has no transform and when a
// TILE mode has no positive scale; the never-silent behavior existed but had no
// test guarding it. These assert the warning independently of the code.
describe('convertImageCropTile — never-silent crop/tile fallbacks', () => {
  it('warns when a CROP image has no crop transform (sub-rect dropped)', () => {
    const push = vi.fn();
    expect(
      convertImageCropTile({ type: 'IMAGE' } as never, 'crop', push),
    ).toEqual({});
    expect(push).toHaveBeenCalledWith('Image', expect.stringContaining('crop'));
  });

  it('warns when a TILE image has a non-positive tile scale (tiling dropped)', () => {
    const push = vi.fn();
    expect(
      convertImageCropTile({ type: 'IMAGE', scale: 0 } as never, 'tile', push),
    ).toEqual({});
    expect(push).toHaveBeenCalledWith(
      'Image',
      expect.stringContaining('tiling'),
    );
  });

  it('does NOT warn on a clean crop (transform present)', () => {
    const push = vi.fn();
    convertImageCropTile(
      {
        type: 'IMAGE',
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      } as never,
      'crop',
      push,
    );
    expect(push).not.toHaveBeenCalled();
  });
});
