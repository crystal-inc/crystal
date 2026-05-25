import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RegisteredFont } from '../../../../src/shapes/text/canvaskit/fontRegistry';

// Mock the lazy CanvasKit loader: returns a fake `Font` ctor we can spy on.
// Each test overrides `getGlyphIDs` to control the returned glyph IDs.
type FontInstance = {
  setVariations?: ReturnType<typeof vi.fn>;
  getGlyphIDs: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};

const fontInstances: FontInstance[] = [];
let nextGlyphIds: Uint16Array = new Uint16Array();
let FontCtorSpy: ReturnType<typeof vi.fn>;
let setVariationsAvailable = true;

vi.mock('../../../../src/shapes/text/canvaskit/loader', () => {
  return {
    loadCanvasKit: vi.fn(async () => {
      // The CanvasKit `Font` ctor takes (typeface, size?) — we ignore both
      // since `getGlyphIDs` doesn't depend on size, only on the typeface's
      // cmap.
      FontCtorSpy = vi.fn((_typeface: unknown, _size?: number) => {
        const instance: FontInstance = {
          getGlyphIDs: vi.fn(() => nextGlyphIds),
          delete: vi.fn(),
        };
        if (setVariationsAvailable) {
          instance.setVariations = vi.fn();
        }
        fontInstances.push(instance);
        return instance;
      });
      return { Font: FontCtorSpy };
    }),
  };
});

import { shapeCodepointsToGlyphs } from '../../../../src/shapes/text/canvaskit/shapeCodepointsToGlyphs';

function fakeRegisteredFont(): RegisteredFont {
  return {
    family: 'Inter',
    weight: 400,
    italic: false,
    hash: 'deadbeef',
    typeface: { _tag: 'typeface' } as unknown as RegisteredFont['typeface'],
    fontFace: {} as RegisteredFont['fontFace'],
    buffer: new Uint8Array([1, 2, 3]).buffer,
  };
}

beforeEach(() => {
  fontInstances.length = 0;
  nextGlyphIds = new Uint16Array();
  setVariationsAvailable = true;
});

describe('shapeCodepointsToGlyphs', () => {
  it('returns a Map<codepoint, glyphId> aligning each input codepoint with its glyph ID', async () => {
    // Codepoints 'a' (0x61), 'b' (0x62), 'c' (0x63) → glyph IDs 11, 22, 33.
    nextGlyphIds = new Uint16Array([11, 22, 33]);
    const out = await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61, 0x62, 0x63]);
    expect(out).toEqual(new Map([[0x61, 11], [0x62, 22], [0x63, 33]]));
  });

  it('preserves glyph id 0 (`.notdef`) in the output — the worker still bakes it', async () => {
    nextGlyphIds = new Uint16Array([0, 5]);
    const out = await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61, 0x9999]);
    expect(out.get(0x61)).toBe(0);
    expect(out.get(0x9999)).toBe(5);
  });

  it('dedupes repeated codepoints in the input (Map semantics)', async () => {
    // Three distinct codepoints; one duplicate. We only ever pass 3 to Skia,
    // and the resulting Map has 3 entries.
    nextGlyphIds = new Uint16Array([10, 20, 30]);
    const out = await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61, 0x62, 0x63, 0x61]);
    expect(out).toEqual(new Map([[0x61, 10], [0x62, 20], [0x63, 30]]));
  });

  it('returns an empty Map when the input is empty (without calling Skia)', async () => {
    const out = await shapeCodepointsToGlyphs(fakeRegisteredFont(), []);
    expect(out.size).toBe(0);
    // Should never have constructed a Font.
    expect(fontInstances.length).toBe(0);
  });

  it('builds the input string from codepoints (not code units) so astral chars stay intact', async () => {
    // U+1F600 GRINNING FACE — assert that what hits getGlyphIDs is the
    // proper surrogate-pair-encoded JS string, not a broken half.
    nextGlyphIds = new Uint16Array([99]);
    await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x1f600]);
    const font = fontInstances[0]!;
    expect(font.getGlyphIDs).toHaveBeenCalledTimes(1);
    const [strArg] = font.getGlyphIDs.mock.calls[0]!;
    expect(strArg).toBe('\u{1F600}');
    // String.length is 2 (UTF-16 code units), but only 1 codepoint.
    expect((strArg as string).length).toBe(2);
  });

  it('passes the numCodePoints arg so Skia interprets surrogate pairs as a single codepoint', async () => {
    nextGlyphIds = new Uint16Array([42, 43]);
    await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61, 0x1f600]);
    const font = fontInstances[0]!;
    const call = font.getGlyphIDs.mock.calls[0]!;
    // Signature: (str, numCodePoints?, output?). We pass numCodePoints
    // explicitly so the high-surrogate doesn't trick the cmap lookup into
    // returning two .notdef IDs.
    expect(call[1]).toBe(2);
  });

  it('forwards variable-font axes via Font.setVariations when present', async () => {
    nextGlyphIds = new Uint16Array([1]);
    await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61], { axes: { wght: 700 } });
    const font = fontInstances[0]!;
    expect(font.setVariations).toBeDefined();
    expect(font.setVariations!).toHaveBeenCalledTimes(1);
    const variations = font.setVariations!.mock.calls[0]![0];
    expect(variations).toEqual([{ axis: 'wght', value: 700 }]);
  });

  it('skips setVariations when no axes are provided', async () => {
    nextGlyphIds = new Uint16Array([1]);
    await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61]);
    const font = fontInstances[0]!;
    expect(font.setVariations!).not.toHaveBeenCalled();
  });

  it('handles CanvasKit builds without Font.setVariations (no-op, no throw)', async () => {
    setVariationsAvailable = false;
    nextGlyphIds = new Uint16Array([1]);
    await expect(
      shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61], { axes: { wght: 700 } }),
    ).resolves.toBeInstanceOf(Map);
  });

  it('always deletes the Font instance to release the Skia handle', async () => {
    nextGlyphIds = new Uint16Array([1]);
    await shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61]);
    const font = fontInstances[0]!;
    expect(font.delete).toHaveBeenCalledTimes(1);
  });

  it('deletes the Font even when getGlyphIDs throws', async () => {
    nextGlyphIds = new Uint16Array([]);
    // Override getGlyphIDs on the next instance to throw.
    const restore = FontCtorSpy;
    void restore;
    // Re-set the loader mock to return a Font whose getGlyphIDs throws.
    fontInstances.length = 0;
    const explodingInstance: FontInstance = {
      getGlyphIDs: vi.fn(() => {
        throw new Error('boom');
      }),
      setVariations: vi.fn(),
      delete: vi.fn(),
    };
    fontInstances.push(explodingInstance);
    // Rewire loader to hand back this exploder Font ctor for the next call.
    const loaderModule = await import('../../../../src/shapes/text/canvaskit/loader');
    (loaderModule.loadCanvasKit as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      Font: vi.fn(() => explodingInstance),
    });

    await expect(shapeCodepointsToGlyphs(fakeRegisteredFont(), [0x61])).rejects.toThrow('boom');
    expect(explodingInstance.delete).toHaveBeenCalledTimes(1);
  });
});
