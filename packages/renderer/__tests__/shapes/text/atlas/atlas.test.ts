import { describe, it, expect } from 'vitest';
import { GlyphAtlas, atlasKey } from '../../../../src/shapes/text/atlas/atlas';

describe('atlasKey', () => {
  it('encodes (fontHash, sizeBucket, weight, glyphId, axes, subpixelBin) deterministically', () => {
    const k1 = atlasKey({ fontHash: 'inter', sizeBucket: 16, weight: 400, glyphId: 42, axes: '', subpixelBin: 0 });
    const k2 = atlasKey({ fontHash: 'inter', sizeBucket: 16, weight: 400, glyphId: 42, axes: '', subpixelBin: 0 });
    expect(k1).toBe(k2);
  });

  it('different subpixel bins yield different keys', () => {
    const a = atlasKey({ fontHash: 'i', sizeBucket: 16, weight: 400, glyphId: 42, axes: '', subpixelBin: 0 });
    const b = atlasKey({ fontHash: 'i', sizeBucket: 16, weight: 400, glyphId: 42, axes: '', subpixelBin: 1 });
    expect(a).not.toBe(b);
  });
});

describe('GlyphAtlas', () => {
  it('spills to a new page when first page fills', () => {
    const atlas = new GlyphAtlas({ pageWidth: 64, pageHeight: 64, maxPages: 8 });
    expect(atlas.alloc(64, 64, 'a', 'R8')!.pageIndex).toBe(0);
    expect(atlas.alloc(64, 64, 'b', 'R8')!.pageIndex).toBe(1);
  });

  it('R8 and RGBA8 pages are separate sets', () => {
    const atlas = new GlyphAtlas({ pageWidth: 2048, pageHeight: 2048, maxPages: 8 });
    const r8 = atlas.alloc(32, 32, 'mono', 'R8')!;
    const rgba = atlas.alloc(32, 32, 'color', 'RGBA8')!;
    expect(r8.pageIndex).toBe(0);
    expect(rgba.pageIndex).toBe(0);
    expect(r8.format).toBe('R8');
    expect(rgba.format).toBe('RGBA8');
  });

  it('LRU sweep evicts tiles older than threshold on alloc failure', () => {
    const atlas = new GlyphAtlas({ pageWidth: 64, pageHeight: 64, maxPages: 1, sweepThreshold: 100 });
    atlas.alloc(64, 64, 'old', 'R8');
    atlas.touch('old', 'R8', 0);
    atlas.advanceFrame(200);
    expect(atlas.alloc(64, 64, 'new', 'R8')).not.toBeNull();
    expect(atlas.has('old', 'R8')).toBe(false);
  });

  it('returns null when capped + nothing to sweep', () => {
    const atlas = new GlyphAtlas({ pageWidth: 64, pageHeight: 64, maxPages: 1, sweepThreshold: 1000 });
    atlas.alloc(64, 64, 'a', 'R8');
    atlas.touch('a', 'R8', 100);
    atlas.advanceFrame(101);
    expect(atlas.alloc(64, 64, 'b', 'R8')).toBeNull();
  });

  it('returns null without growing pages[] when tile exceeds page size', () => {
    const atlas = new GlyphAtlas({ pageWidth: 64, pageHeight: 64, maxPages: 8 });
    expect(atlas.alloc(65, 64, 'oversized-w', 'R8')).toBeNull();
    expect(atlas.alloc(64, 65, 'oversized-h', 'R8')).toBeNull();
    expect(atlas.alloc(1000, 1000, 'huge', 'RGBA8')).toBeNull();
    // Verify subsequent valid alloc still lands at pageIndex 0 (no empty pages leaked)
    expect(atlas.alloc(64, 64, 'fits', 'R8')!.pageIndex).toBe(0);
  });
});
