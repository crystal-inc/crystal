import { describe, expect, it } from 'vitest';
import { picsumSearch } from '@/features/editor/core/workspace/picsumSearch';

describe('picsumSearch', () => {
  it('returns keyless Lorem Picsum URLs for a query', () => {
    const photos = picsumSearch({ query: 'mountain lake' });
    expect(photos.length).toBeGreaterThan(0);
    for (const p of photos) {
      expect(p.provider).toBe('picsum');
      expect(p.url).toMatch(/^https:\/\/picsum\.photos\/seed\//);
      expect(p.alt).toBe('mountain lake');
      expect(p.width).toBeGreaterThan(0);
      expect(p.height).toBeGreaterThan(0);
    }
  });

  it('is stable: the same query yields the same URLs', () => {
    const a = picsumSearch({ query: 'coffee shop' });
    const b = picsumSearch({ query: 'coffee shop' });
    expect(a.map((p) => p.url)).toEqual(b.map((p) => p.url));
  });

  it('gives each photo a distinct seed so index picks different images', () => {
    const photos = picsumSearch({ query: 'forest', perPage: 4 });
    expect(photos).toHaveLength(4);
    const urls = new Set(photos.map((p) => p.url));
    expect(urls.size).toBe(4);
  });

  it('distinct queries do not collide', () => {
    const a = picsumSearch({ query: 'sunset' })[0]!.url;
    const b = picsumSearch({ query: 'sunrise' })[0]!.url;
    expect(a).not.toBe(b);
  });

  it('sizes by orientation', () => {
    expect(picsumSearch({ query: 'x', orientation: 'landscape' })[0]).toMatchObject({
      width: 800,
      height: 600,
    });
    expect(picsumSearch({ query: 'x', orientation: 'portrait' })[0]).toMatchObject({
      width: 600,
      height: 800,
    });
    expect(picsumSearch({ query: 'x', orientation: 'square' })[0]).toMatchObject({
      width: 600,
      height: 600,
    });
  });

  it('defaults to ~5 photos, honors perPage', () => {
    expect(picsumSearch({ query: 'x' })).toHaveLength(5);
    expect(picsumSearch({ query: 'x', perPage: 3 })).toHaveLength(3);
  });
});
