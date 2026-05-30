import { describe, it, expect, vi, beforeEach } from 'vitest';

const { storeMock, getStoreMock, getRegisteredMock, isBundledMock, getHbMock } = vi.hoisted(() => ({
  storeMock: { getPaths: vi.fn(), setPaths: vi.fn() },
  getStoreMock: vi.fn(),
  getRegisteredMock: vi.fn(),
  isBundledMock: vi.fn(),
  getHbMock: vi.fn(),
}));

vi.mock('../../../../src/shapes/text/sdf/activeFontStore', () => ({
  getActiveFontStore: getStoreMock,
}));
vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getRegistered: getRegisteredMock,
  isBundledFont: isBundledMock,
}));
vi.mock('../../../../src/shapes/text/harfbuzzjs/loader', () => ({
  getHarfBuzz: getHbMock,
}));

import { ensureBundledGlyphPaths } from '../../../../src/shapes/text/render/ensureBundledGlyphPaths';

// Minimal layout fixture: one line, one run.
function layoutOf(text: string, font = { fontFamily: 'Inter', fontWeight: 400, fontStyle: 'normal' }) {
  return {
    lines: [{ runs: [{ ...font, text }] }],
  } as any;
}

// Fake HarfBuzz font: maps codepoints → gid + a path string. cp 0 means "no
// glyph" (cmap miss). Throws for cp marked `throwCp` (outline-less).
function fakeRegistered(opts: {
  hash?: string;
  upem?: number;
  defaultAxes?: Record<string, number>;
  cover?: (cp: number) => number; // cp → gid (0 = miss)
  pathFor?: (gid: number) => string;
  setVariations?: (vars: unknown[]) => void;
}) {
  return {
    hash: opts.hash ?? 'h1',
    defaultAxes: opts.defaultAxes,
    face: { upem: opts.upem ?? 2048 },
    font: {
      nominalGlyph: (cp: number) => (opts.cover ? opts.cover(cp) : cp),
      glyphToPath: (gid: number) => (opts.pathFor ? opts.pathFor(gid) : `M0 0 H${gid}`),
      setVariations: opts.setVariations,
    },
  };
}

beforeEach(() => {
  storeMock.getPaths.mockReset();
  storeMock.setPaths.mockReset();
  getStoreMock.mockReset().mockReturnValue(storeMock);
  getRegisteredMock.mockReset();
  isBundledMock.mockReset().mockReturnValue(true);
  getHbMock.mockReset().mockReturnValue(null);
});

describe('ensureBundledGlyphPaths', () => {
  it('extracts outlines for a bundled font with an empty path map and commits them with upem', () => {
    storeMock.getPaths.mockReturnValue(new Map());
    getRegisteredMock.mockReturnValue(fakeRegistered({ upem: 2048 }));

    ensureBundledGlyphPaths(layoutOf('Aб'));

    expect(storeMock.setPaths).toHaveBeenCalledTimes(1);
    const [key, paths, upem] = storeMock.setPaths.mock.calls[0]!;
    expect(key).toMatchObject({ family: 'Inter', weight: 400, italic: false, fontHash: 'h1' });
    expect(paths.get(0x41)).toBe(`M0 0 H${0x41}`); // 'A'
    expect(paths.get(0x431)).toBe(`M0 0 H${0x431}`); // 'б'
    expect(upem).toBe(2048);
  });

  it('is a no-op for non-bundled fonts (their paths come from the worker bake)', () => {
    isBundledMock.mockReturnValue(false);
    getRegisteredMock.mockReturnValue(fakeRegistered({}));
    ensureBundledGlyphPaths(layoutOf('A'));
    expect(storeMock.setPaths).not.toHaveBeenCalled();
  });

  it('skips codepoints already present (no redundant re-extraction)', () => {
    storeMock.getPaths.mockReturnValue(new Map([[0x41, 'EXISTING']]));
    getRegisteredMock.mockReturnValue(fakeRegistered({}));
    ensureBundledGlyphPaths(layoutOf('A')); // only 'A', already present
    expect(storeMock.setPaths).not.toHaveBeenCalled();
  });

  it('skips cmap-miss codepoints (nominalGlyph === 0) — e.g. CJK on Inter', () => {
    storeMock.getPaths.mockReturnValue(new Map());
    // 'A' covered (gid 0x41), '中' (0x4e2d) not covered (gid 0).
    getRegisteredMock.mockReturnValue(
      fakeRegistered({ cover: (cp) => (cp === 0x4e2d ? 0 : cp) }),
    );
    ensureBundledGlyphPaths(layoutOf('A中'));
    const [, paths] = storeMock.setPaths.mock.calls[0]!;
    expect(paths.has(0x41)).toBe(true);
    expect(paths.has(0x4e2d)).toBe(false);
  });

  it('applies the slot variation axes (wght=700) before extraction so bold strokes trace the 700 contour', () => {
    storeMock.getPaths.mockReturnValue(new Map());
    const setVariations = vi.fn();
    getHbMock.mockReturnValue({ Variation: class { constructor(public tag: string, public value: number) {} } });
    getRegisteredMock.mockReturnValue(
      fakeRegistered({ defaultAxes: { wght: 700 }, setVariations }),
    );
    ensureBundledGlyphPaths(layoutOf('A', { fontFamily: 'Inter', fontWeight: 700, fontStyle: 'normal' }));
    expect(setVariations).toHaveBeenCalledTimes(1);
    const vars = setVariations.mock.calls[0]![0];
    expect(vars[0]).toMatchObject({ tag: 'wght', value: 700 });
  });

  it('no-ops when no font store is active', () => {
    getStoreMock.mockReturnValue(null);
    getRegisteredMock.mockReturnValue(fakeRegistered({}));
    ensureBundledGlyphPaths(layoutOf('A'));
    expect(storeMock.setPaths).not.toHaveBeenCalled();
  });

  it('no-ops on an empty layout', () => {
    ensureBundledGlyphPaths({ lines: [] } as any);
    expect(storeMock.setPaths).not.toHaveBeenCalled();
  });
});
