import { describe, it, expect } from 'vitest';
import { AtlasPage } from '../../../../src/shapes/text/atlas/page';

describe('AtlasPage', () => {
  it('packs a tile and returns bin coordinates', () => {
    const page = new AtlasPage({ width: 2048, height: 2048, format: 'R8' });
    const bin = page.packOne(64, 64, 'glyph:42');
    expect(bin).not.toBeNull();
    expect(bin!.w).toBe(64);
  });

  it('returns null when page is full', () => {
    const page = new AtlasPage({ width: 64, height: 64, format: 'R8' });
    expect(page.packOne(64, 64, 'a')).not.toBeNull();
    expect(page.packOne(8, 8, 'b')).toBeNull();
  });

  it('touch() updates lastFrame', () => {
    const page = new AtlasPage({ width: 2048, height: 2048, format: 'R8' });
    const bin = page.packOne(64, 64, 'g')!;
    expect(bin.lastFrame).toBe(-1);    // sentinel before first touch
    page.touch(bin.id, 100);
    expect(bin.lastFrame).toBe(100);
  });

  it('unref() frees space so the same area can be repacked', () => {
    const page = new AtlasPage({ width: 64, height: 64, format: 'R8' });
    expect(page.packOne(64, 64, 'a')).not.toBeNull();
    expect(page.packOne(8, 8, 'b')).toBeNull();        // full
    page.unref('a');
    expect(page.has('a')).toBe(false);
    expect(page.packOne(64, 64, 'c')).not.toBeNull();  // space freed
  });

  it('unref() of unknown id is a no-op', () => {
    const page = new AtlasPage({ width: 64, height: 64, format: 'R8' });
    expect(() => page.unref('missing')).not.toThrow();
  });
});
