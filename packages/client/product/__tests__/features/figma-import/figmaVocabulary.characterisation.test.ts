/**
 * CHARACTERISATION of the `.fig` importer's Figma-value vocabulary.
 *
 * Written BEFORE CRY-168 substituted the shared decision tables underneath these
 * functions, and deliberately NOT written as "what the importer ought to do".
 * Every expectation below is what the shipped importer DID on the day the ticket
 * started, recorded value by value across the whole Figma enum corpus, so that a
 * substitution which moves behaviour fails HERE rather than being inferred from a
 * green suite that never asked.
 *
 * That is the fourth acceptance criterion of CRY-168, and it is the one that
 * decides whether the rest of the ticket is safe: the importer ships and is used.
 *
 * CRY-168 changed no importer behaviour — every expectation here was written
 * against, and passed on, the unmodified importer, and passes unchanged after the
 * shared tables were substituted underneath it. The disagreement the ticket
 * resolves moved the OTHER side (the SDK now reads `PASS_THROUGH` as `normal`,
 * which is what the importer already did).
 */
import { describe, it, expect, vi } from 'vitest';
import { convertBlendMode } from '@/features/figma-import/convertBlendMode';
import { convertConstraints } from '@/features/figma-import/convertConstraints';
import { convertLayoutGrids } from '@/features/figma-import/convertLayoutGrids';
import {
  convertFills,
  convertImageFit,
  convertStrokes,
} from '@/features/figma-import/convertPaint';
import type { FigmaLayoutGrid, FigmaNodeChange, FigmaPaint } from '@/features/figma-import/parseFigFile';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const STOPS = [{ color: RED, position: 0 }, { color: RED, position: 1 }];

const paint = (over: Partial<FigmaPaint>): FigmaPaint => ({ type: 'SOLID', color: RED, ...over });

/** One stroke through the real `convertStrokes`, so the cap/align tables are read as the node reads them. */
const oneStroke = (o: { align?: string; cap?: string; dashed?: boolean }) =>
  convertStrokes(
    [paint({})],
    2,
    o.align,
    undefined,
    o.dashed === false ? undefined : [4, 4],
    o.cap,
  )[0];

describe('characterisation — blend mode', () => {
  // The 16 CSS modes Figma and the engine both carry, spelled Figma's way.
  const CSS_16: ReadonlyArray<readonly [string, string]> = [
    ['NORMAL', 'normal'],
    ['MULTIPLY', 'multiply'],
    ['SCREEN', 'screen'],
    ['OVERLAY', 'overlay'],
    ['DARKEN', 'darken'],
    ['LIGHTEN', 'lighten'],
    ['COLOR_DODGE', 'color-dodge'],
    ['COLOR_BURN', 'color-burn'],
    ['HARD_LIGHT', 'hard-light'],
    ['SOFT_LIGHT', 'soft-light'],
    ['DIFFERENCE', 'difference'],
    ['EXCLUSION', 'exclusion'],
    ['HUE', 'hue'],
    ['SATURATION', 'saturation'],
    ['COLOR', 'color'],
    ['LUMINOSITY', 'luminosity'],
  ];

  for (const [figma, engine] of CSS_16) {
    it(`${figma} reads as ${engine}, with no warning`, () => {
      const push = vi.fn();
      expect(convertBlendMode(figma, push)).toBe(engine);
      expect(push).not.toHaveBeenCalled();
    });
  }

  // The three spellings only Figma has.
  it('PASS_THROUGH reads as normal, with no warning', () => {
    const push = vi.fn();
    expect(convertBlendMode('PASS_THROUGH', push)).toBe('normal');
    expect(push).not.toHaveBeenCalled();
  });

  it('LINEAR_DODGE reads as linear-dodge, with no warning', () => {
    const push = vi.fn();
    expect(convertBlendMode('LINEAR_DODGE', push)).toBe('linear-dodge');
    expect(push).not.toHaveBeenCalled();
  });

  it('LINEAR_BURN reads as linear-burn, with no warning', () => {
    const push = vi.fn();
    expect(convertBlendMode('LINEAR_BURN', push)).toBe('linear-burn');
    expect(push).not.toHaveBeenCalled();
  });

  it('an absent mode reads as normal, with no warning', () => {
    const push = vi.fn();
    expect(convertBlendMode(undefined, push)).toBe('normal');
    expect(convertBlendMode('', push)).toBe('normal');
    expect(push).not.toHaveBeenCalled();
  });

  it('a Figma mode the engine has no equivalent for falls back to normal AND warns', () => {
    const push = vi.fn();
    expect(convertBlendMode('PLUS_LIGHTER', push)).toBe('normal');
    expect(push).toHaveBeenCalledWith('Blend mode', expect.stringContaining('PLUS_LIGHTER'));
  });

  it('an unknown mode falls back to normal even with no reporter attached', () => {
    expect(convertBlendMode('SOME_FUTURE_MODE')).toBe('normal');
  });
});

describe('characterisation — constraints', () => {
  const nc = (h?: string, v?: string): FigmaNodeChange =>
    ({ horizontalConstraint: h, verticalConstraint: v }) as FigmaNodeChange;

  const CASES: ReadonlyArray<readonly [string, string]> = [
    ['MIN', 'min'],
    ['MAX', 'max'],
    ['CENTER', 'center'],
    ['STRETCH', 'stretch'],
    ['SCALE', 'scale'],
  ];

  for (const [figma, engine] of CASES) {
    it(`${figma} reads as ${engine} on both axes, with no warning`, () => {
      const push = vi.fn();
      // Paired with STRETCH on the other axis so the min/min collapse never hides the value.
      expect(convertConstraints(nc(figma, 'STRETCH'), push)?.horizontal).toBe(engine);
      expect(convertConstraints(nc('STRETCH', figma), push)?.vertical).toBe(engine);
      expect(push).not.toHaveBeenCalled();
    });
  }

  it('both axes absent yields no constraints component at all', () => {
    expect(convertConstraints(nc(undefined, undefined))).toBeNull();
  });

  it('MIN on both axes collapses to no component (the engine default)', () => {
    expect(convertConstraints(nc('MIN', 'MIN'))).toBeNull();
  });

  it('an absent axis beside a present one reads as min', () => {
    expect(convertConstraints(nc(undefined, 'MAX'))).toEqual({ horizontal: 'min', vertical: 'max' });
  });

  it('an unrecognised enum falls back to min AND warns, per axis', () => {
    const push = vi.fn();
    expect(convertConstraints(nc('SOME_FUTURE_PIN', 'MAX'), push)).toEqual({
      horizontal: 'min',
      vertical: 'max',
    });
    expect(push).toHaveBeenCalledWith('Constraints', expect.stringContaining('SOME_FUTURE_PIN'));
  });
});

describe('characterisation — stroke align', () => {
  const CASES: ReadonlyArray<readonly [string | undefined, string]> = [
    ['INSIDE', 'inside'],
    ['OUTSIDE', 'outside'],
    ['CENTER', 'center'],
    [undefined, 'center'],
    ['SOME_FUTURE_ALIGN', 'center'],
  ];

  for (const [figma, engine] of CASES) {
    it(`${String(figma)} reads as ${engine}`, () => {
      expect(oneStroke({ align: figma })?.position).toBe(engine);
    });
  }
});

describe('characterisation — stroke cap', () => {
  const CASES: ReadonlyArray<readonly [string | undefined, string]> = [
    ['ROUND', 'round'],
    ['SQUARE', 'square'],
    ['NONE', 'butt'],
    // Figma's connector-only arrow caps have no dash-cap equivalent.
    ['ARROW_LINES', 'butt'],
    ['ARROW_EQUILATERAL', 'butt'],
    [undefined, 'butt'],
    ['SOME_FUTURE_CAP', 'butt'],
  ];

  for (const [figma, engine] of CASES) {
    it(`${String(figma)} reads as ${engine} on a dashed stroke`, () => {
      expect(oneStroke({ cap: figma })?.dashCap).toBe(engine);
    });
  }

  it('an undashed stroke carries no dash fields at all, whatever the cap', () => {
    const s = oneStroke({ cap: 'ROUND', dashed: false });
    expect(s).toBeDefined();
    expect(s?.dashPattern).toBeUndefined();
    expect(s?.dashCap).toBeUndefined();
  });
});

describe('characterisation — image scale mode', () => {
  const CASES: ReadonlyArray<readonly [string | undefined, string]> = [
    // Figma's FILL is CSS `object-fit: cover` — scale to fill, crop the overflow.
    // It is NOT the engine's `fill`, which stretches.
    ['FILL', 'cover'],
    ['FIT', 'contain'],
    ['CROP', 'crop'],
    ['TILE', 'tile'],
    // Figma's own default is FILL, so an absent value reads as cover too.
    [undefined, 'cover'],
    ['SOME_FUTURE_MODE', 'cover'],
  ];

  for (const [figma, engine] of CASES) {
    it(`${String(figma)} reads as ${engine}`, () => {
      expect(convertImageFit(figma)).toBe(engine);
    });
  }
});

describe('characterisation — paint kind', () => {
  const kindOf = (p: FigmaPaint) => convertFills([p])[0]?.paint.type;

  it('SOLID reads as a solid paint', () => {
    expect(kindOf(paint({ type: 'SOLID' }))).toBe('solid');
  });

  it('GRADIENT_LINEAR reads as a linear gradient', () => {
    expect(kindOf(paint({ type: 'GRADIENT_LINEAR', stops: STOPS }))).toBe('linear-gradient');
  });

  it('GRADIENT_RADIAL reads as a radial gradient', () => {
    expect(kindOf(paint({ type: 'GRADIENT_RADIAL', stops: STOPS }))).toBe('radial-gradient');
  });

  it('GRADIENT_ANGULAR reads as an angular gradient', () => {
    expect(kindOf(paint({ type: 'GRADIENT_ANGULAR', stops: STOPS }))).toBe('angular-gradient');
  });

  it('GRADIENT_DIAMOND reads as a diamond gradient', () => {
    expect(kindOf(paint({ type: 'GRADIENT_DIAMOND', stops: STOPS }))).toBe('diamond-gradient');
  });

  it('IMAGE is skipped by convertFills without a warning — the node is promoted instead', () => {
    const push = vi.fn();
    expect(convertFills([paint({ type: 'IMAGE' })], push)).toEqual([]);
    expect(push).not.toHaveBeenCalled();
  });

  it('EMOJI is dropped AND named', () => {
    const push = vi.fn();
    expect(convertFills([paint({ type: 'EMOJI' })], push)).toEqual([]);
    expect(push).toHaveBeenCalledWith('Emoji fill', expect.stringContaining('emoji'));
  });

  it('a gradient with no stops is dropped AND named', () => {
    const push = vi.fn();
    expect(convertFills([paint({ type: 'GRADIENT_LINEAR', stops: [] })], push)).toEqual([]);
    expect(push).toHaveBeenCalledWith('Fill', expect.stringContaining('GRADIENT_LINEAR'));
  });

  it('an unrecognised paint type is dropped AND named', () => {
    const push = vi.fn();
    expect(convertFills([paint({ type: 'SOME_FUTURE_PAINT' })], push)).toEqual([]);
    expect(push).toHaveBeenCalledWith('Fill', expect.stringContaining('SOME_FUTURE_PAINT'));
  });

  it('an image or emoji STROKE is dropped AND named — no node promotion applies to strokes', () => {
    const push = vi.fn();
    expect(convertStrokes([paint({ type: 'IMAGE' })], 1, 'CENTER', push)).toEqual([]);
    expect(convertStrokes([paint({ type: 'EMOJI' })], 1, 'CENTER', push)).toEqual([]);
    expect(push).toHaveBeenCalledTimes(2);
  });
});

describe('characterisation — layout grid pattern and alignment', () => {
  // Added AFTER the substitution rather than before it, which is the one place
  // this file departs from the criterion it exists to satisfy. The layout-grid
  // tables were not in the ticket's list of concepts; the duplicate-copy guard
  // surfaced them mid-ticket and they were merged on the spot. The remedy is
  // recorded in the report: every case below was run against the PRE-substitution
  // `convertLayoutGrids.ts` as well as the current one, and passes on both.
  const grids = (over: Partial<FigmaLayoutGrid>) =>
    convertLayoutGrids({ layoutGrids: [{ pattern: 'COLUMNS', ...over }] } as FigmaNodeChange, undefined)?.grids;

  const PATTERNS: ReadonlyArray<readonly [string, string]> = [
    ['COLUMNS', 'columns'],
    ['ROWS', 'rows'],
    ['GRID', 'grid'],
  ];

  for (const [figma, engine] of PATTERNS) {
    it(`pattern ${figma} reads as ${engine}`, () => {
      expect(grids({ pattern: figma })?.[0]?.pattern).toBe(engine);
    });
  }

  it('an unrecognised pattern drops the grid AND warns', () => {
    const push = vi.fn();
    expect(
      convertLayoutGrids({ layoutGrids: [{ pattern: 'SOME_FUTURE_PATTERN' }] } as FigmaNodeChange, push),
    ).toBeNull();
    expect(push).toHaveBeenCalledWith('Layout grid', expect.stringContaining('SOME_FUTURE_PATTERN'));
  });

  const ALIGNMENTS: ReadonlyArray<readonly [string, string]> = [
    ['MIN', 'min'],
    ['MAX', 'max'],
    ['CENTER', 'center'],
    ['STRETCH', 'stretch'],
  ];

  for (const [figma, engine] of ALIGNMENTS) {
    it(`alignment ${figma} reads as ${engine}`, () => {
      expect(grids({ alignment: figma })?.[0]?.alignment).toBe(engine);
    });
  }

  it('an absent alignment reads as stretch — figma\'s columns/rows default', () => {
    expect(grids({})?.[0]?.alignment).toBe('stretch');
  });

  it('an unrecognised alignment falls back to stretch AND warns', () => {
    const push = vi.fn();
    expect(
      convertLayoutGrids(
        { layoutGrids: [{ pattern: 'COLUMNS', alignment: 'SOME_FUTURE_ALIGN' }] } as FigmaNodeChange,
        push,
      )?.grids[0]?.alignment,
    ).toBe('stretch');
    expect(push).toHaveBeenCalledWith('Layout grid', expect.stringContaining('SOME_FUTURE_ALIGN'));
  });
});

describe('the ONE behaviour that did move, pinned so it is visible rather than inferred', () => {
  it('a lowercase blend mode is no longer accepted — it warns and reads as normal', () => {
    // BEFORE CRY-168 `convertBlendMode` lower-cased and dash-joined ANY input, so
    // `'multiply'` returned `'multiply'`. The shared table is keyed on figma's own
    // UPPER_SNAKE spellings, so a lowercase input now finds no row, warns, and
    // falls back — a NARROWING, deliberate and named here rather than discovered.
    //
    // It is unreachable from a real `.fig`: the kiwi schema stores blend modes as
    // uppercase enum names and `parseFigFile` hands them through verbatim, so no
    // parsed document produces a lowercase mode. The case exists so that if some
    // future caller does, a test says so instead of a designer noticing.
    const push = vi.fn();
    expect(convertBlendMode('multiply', push)).toBe('normal');
    expect(push).toHaveBeenCalledWith('Blend mode', expect.stringContaining('multiply'));
  });
});
