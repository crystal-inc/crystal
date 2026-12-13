import { describe, expect, it } from 'vitest';
import type { WorkspaceFontResource } from '../../src/design-document/WorkspaceDoc';
import { findDocumentFonts } from '../../src/resources/findDocumentFont';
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
