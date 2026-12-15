import { describe, expect, it } from 'vitest';
import type { WorkspaceFontResource } from '../../src/design-document/WorkspaceDoc';
import {
  findDocumentFallbackFonts,
  findDocumentFonts,
} from '../../src/resources/findDocumentFont';
import { syntheticFontFace } from '../../src/testing';

// Faces as documents store them. The loader stamped `axes: { wght }` on
// static files too, so the stamp says nothing about variability: only the
// bytes (an `fvar` `wght` axis) do.
const staticFace = (
  id: string,
  weight: number,
  extra: Partial<WorkspaceFontResource> = {},
): WorkspaceFontResource => ({
  id,
  family: 'Inter',
  weight,
  italic: false,
  bytes: syntheticFontFace({ weightClass: weight, marker: weight / 100 }),
  axes: { wght: weight },
  ...extra,
});
const variableFace = (
  id: string,
  weight: number,
  range = { min: 100, default: 400, max: 900 },
): WorkspaceFontResource => ({
  id,
  family: 'Inter',
  weight,
  italic: false,
  bytes: syntheticFontFace({ weightClass: 400, wght: range, marker: 42 }),
  axes: { wght: weight },
});
const ids = (fonts: readonly WorkspaceFontResource[]) =>
  fonts.map((font) => font.id);

describe('findDocumentFonts', () => {
  const statics = [staticFace('xl', 200), staticFace('bold', 700)];

  it.each([
    [100, []],
    [200, ['xl']],
    [250, []],
    [300, []],
    [350, []],
    [400, []],
    [500, []],
    [600, []],
    [700, ['bold']],
    [800, []],
    [900, []],
  ] as const)(
    'with static 200 and 700 stored, weight %i resolves to %j',
    (weight, expected) => {
      expect(ids(findDocumentFonts(statics, 'Inter', weight, false))).toEqual(
        expected,
      );
    },
  );

  it('reuses a variable face at any weight its axis covers', () => {
    const fonts = [variableFace('variable', 400), staticFace('bold', 700)];
    expect(ids(findDocumentFonts(fonts, 'Inter', 300, false))).toEqual([
      'variable',
    ]);
    expect(ids(findDocumentFonts(fonts, 'Inter', 700, false))).toEqual([
      'bold',
    ]);
  });

  it('does not reuse a variable face outside its weight axis', () => {
    const fonts = [
      variableFace('variable', 400, { min: 300, default: 400, max: 700 }),
    ];
    expect(ids(findDocumentFonts(fonts, 'Inter', 300, false))).toEqual([
      'variable',
    ]);
    expect(findDocumentFonts(fonts, 'Inter', 100, false)).toEqual([]);
    expect(findDocumentFonts(fonts, 'Inter', 900, false)).toEqual([]);
  });

  it('returns every Unicode subset of the selected face', () => {
    const fonts = [
      staticFace('latin', 700, { subsetTag: 'latin' }),
      staticFace('latin-ext', 700, { subsetTag: 'latin-ext' }),
      staticFace('xl', 200),
    ];
    expect(ids(findDocumentFonts(fonts, 'Inter', 700, false))).toEqual([
      'latin',
      'latin-ext',
    ]);
  });

  describe('two binaries stored for one subset of a tuple', () => {
    const near = staticFace('z-near', 400, {
      bytes: syntheticFontFace({ weightClass: 400, marker: 1 }),
    });
    const off = staticFace('a-off', 400, {
      bytes: syntheticFontFace({ weightClass: 450, marker: 2 }),
    });
    const opaqueA = staticFace('a-opaque', 400, {
      bytes: new Uint8Array([1]),
    });
    const opaqueB = staticFace('b-opaque', 400, {
      bytes: new Uint8Array([2]),
    });
    const extended = staticFace('latin-ext', 400, { subsetTag: 'latin-ext' });

    it.each([
      ['bytes closest to the weight win over the id', [off, near], ['z-near']],
      ['readable bytes win over unreadable ones', [opaqueA, near], ['z-near']],
      [
        'an equal pair goes to the smaller id',
        [opaqueB, opaqueA],
        ['a-opaque'],
      ],
      [
        'other subsets of the tuple are kept',
        [extended, off, near],
        ['latin-ext', 'z-near'],
      ],
    ] as const)('%s, in either stored order', (_, fonts, expected) => {
      for (const order of [[...fonts], [...fonts].reverse()])
        expect(
          ids(findDocumentFonts(order, 'Inter', 400, false)).sort(),
        ).toEqual([...expected].sort());
    });
  });

  describe('in either stored order', () => {
    const both = <T>(fonts: readonly T[]) => [[...fonts], [...fonts].reverse()];

    it('reuses the lighter of two variable faces stored equally far from the weight', () => {
      const fonts = [variableFace('v-500', 500), variableFace('v-300', 300)];
      for (const order of both(fonts))
        expect(ids(findDocumentFonts(order, 'Inter', 400, false))).toEqual([
          'v-300',
        ]);
    });

    it('lets the id decide between a variable face and a static face of the exact weight', () => {
      const fonts = [
        variableFace('b-variable', 400),
        staticFace('a-static', 400),
      ];
      for (const order of both(fonts))
        expect(ids(findDocumentFonts(order, 'Inter', 400, false))).toEqual([
          'a-static',
        ]);
    });

    it('picks within the italic faces only', () => {
      const upright = staticFace('a-upright', 400);
      const near = staticFace('z-italic', 400, {
        italic: true,
        bytes: syntheticFontFace({ weightClass: 400, marker: 3 }),
      });
      const off = staticFace('b-italic', 400, {
        italic: true,
        bytes: syntheticFontFace({ weightClass: 460, marker: 4 }),
      });
      for (const order of both([upright, off, near]))
        expect(ids(findDocumentFonts(order, 'Inter', 400, true))).toEqual([
          'z-italic',
        ]);
    });

    it('reuses a variable face whose range covers a weight no face is stored at', () => {
      const narrow = variableFace('narrow', 400, {
        min: 300,
        default: 400,
        max: 500,
      });
      const fonts = [narrow, staticFace('bold', 700)];
      for (const order of both(fonts)) {
        expect(ids(findDocumentFonts(order, 'Inter', 450, false))).toEqual([
          'narrow',
        ]);
        expect(findDocumentFonts(order, 'Inter', 600, false)).toEqual([]);
      }
    });

    it('keeps one saved fallback face per subset of each tuple', () => {
      const fallback = (id: string, weightClass: number, marker: number) =>
        staticFace(id, 400, {
          family: 'Noto Sans Arabic',
          isFallback: true,
          bytes: syntheticFontFace({ weightClass, marker }),
        });
      const fonts = [
        fallback('z-near', 400, 1),
        fallback('a-off', 440, 2),
        fallback('mislabeled', 700, 3),
        staticFace('inter', 400),
      ];
      for (const order of both(fonts))
        expect(ids(findDocumentFallbackFonts(order))).toEqual(['z-near']);
    });
  });

  describe('a damaged document', () => {
    // Earlier builds stored static Bold bytes as "Inter 300".
    const damaged = staticFace('bold-as-light', 300, {
      bytes: syntheticFontFace({ weightClass: 700, marker: 7 }),
    });

    it('never serves a face whose bytes are another weight', () => {
      expect(findDocumentFonts([damaged], 'Inter', 300, false)).toEqual([]);
      expect(
        findDocumentFonts(
          [damaged, staticFace('bold', 700)],
          'Inter',
          300,
          false,
        ),
      ).toEqual([]);
    });

    it('falls through to a variable face instead', () => {
      expect(
        ids(
          findDocumentFonts(
            [damaged, variableFace('variable', 400)],
            'Inter',
            300,
            false,
          ),
        ),
      ).toEqual(['variable']);
    });

    it('still serves a variable face stored at the weight it was used at', () => {
      const reused = variableFace('variable-300', 300);
      expect(ids(findDocumentFonts([reused], 'Inter', 300, false))).toEqual([
        'variable-300',
      ]);
    });
  });

  it('trusts the record of a face whose bytes it cannot read, at its own weight only', () => {
    const opaque = staticFace('opaque', 700, {
      bytes: new Uint8Array([7, 0, 0]),
    });
    expect(ids(findDocumentFonts([opaque], 'Inter', 700, false))).toEqual([
      'opaque',
    ]);
    expect(findDocumentFonts([opaque], 'Inter', 300, false)).toEqual([]);
  });
});
