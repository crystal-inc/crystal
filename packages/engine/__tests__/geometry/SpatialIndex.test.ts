import { describe, it, expect } from 'vitest';
import { SpatialIndex } from '@repo/engine/geometry';
import type { Bounds } from '@repo/engine/geometry';

const b = (x: number, y: number, width: number, height: number): Bounds => ({
  x,
  y,
  width,
  height,
});

describe('SpatialIndex', () => {
  it('search returns ids whose AABB intersects the query rect', () => {
    const index = new SpatialIndex();
    index.insert('a', b(0, 0, 10, 10));
    index.insert('b', b(100, 100, 10, 10));
    index.insert('c', b(5, 5, 10, 10));

    const hits = index.search(b(0, 0, 8, 8)).sort();
    expect(hits).toEqual(['a', 'c']);
    expect(index.search(b(100, 100, 1, 1))).toEqual(['b']);
    expect(index.search(b(500, 500, 1, 1))).toEqual([]);
  });

  it('update moves an entry with no ghost left at the old location', () => {
    const index = new SpatialIndex();
    index.insert('a', b(0, 0, 10, 10));

    index.update('a', b(200, 200, 10, 10));

    // old location no longer hits
    expect(index.search(b(0, 0, 10, 10))).toEqual([]);
    // new location hits
    expect(index.search(b(200, 200, 10, 10))).toEqual(['a']);
    expect(index.size).toBe(1);
  });

  it('remove drops an entry', () => {
    const index = new SpatialIndex();
    index.insert('a', b(0, 0, 10, 10));
    index.insert('b', b(0, 0, 10, 10));

    index.remove('a');

    expect(index.has('a')).toBe(false);
    expect(index.has('b')).toBe(true);
    expect(index.search(b(0, 0, 10, 10))).toEqual(['b']);
    expect(index.size).toBe(1);
  });

  it('remove of an unknown id is a no-op', () => {
    const index = new SpatialIndex();
    index.insert('a', b(0, 0, 10, 10));
    expect(() => index.remove('missing')).not.toThrow();
    expect(index.size).toBe(1);
  });

  it('bulkLoad replaces all entries; old ids are gone', () => {
    const index = new SpatialIndex();
    index.insert('old1', b(0, 0, 10, 10));
    index.insert('old2', b(0, 0, 10, 10));

    index.bulkLoad([
      ['new1', b(0, 0, 10, 10)],
      ['new2', b(50, 50, 10, 10)],
    ]);

    expect(index.has('old1')).toBe(false);
    expect(index.has('old2')).toBe(false);
    expect(index.has('new1')).toBe(true);
    expect(index.has('new2')).toBe(true);
    expect(index.size).toBe(2);
    expect(index.search(b(0, 0, 10, 10))).toEqual(['new1']);
  });

  it('has and clear behave as expected', () => {
    const index = new SpatialIndex();
    index.insert('a', b(0, 0, 10, 10));
    expect(index.has('a')).toBe(true);
    expect(index.size).toBe(1);

    index.clear();
    expect(index.has('a')).toBe(false);
    expect(index.size).toBe(0);
    expect(index.search(b(0, 0, 10, 10))).toEqual([]);
  });

  it('update on a not-yet-inserted id inserts it', () => {
    const index = new SpatialIndex();
    index.update('a', b(0, 0, 10, 10));
    expect(index.has('a')).toBe(true);
    expect(index.search(b(0, 0, 10, 10))).toEqual(['a']);
  });
});

describe('SpatialIndex batch reconciliation', () => {
  it('removes unreported descendants outside any assumed world boundary while retaining unchanged entries', () => {
    const index = new SpatialIndex();
    index.bulkLoad([
      ['gone', b(4e9, -4e9, 5, 5)],
      ['kept', b(0, 0, 5, 5)],
    ]);
    index.updateMany(
      new Map([['new', b(10, 10, 5, 5)]]),
      (id) => id !== 'gone',
    );
    expect(index.has('gone')).toBe(false);
    expect(index.search(b(4e9, -4e9, 5, 5))).toEqual([]);
    expect(index.search(b(-1, -1, 20, 20)).sort()).toEqual(['kept', 'new']);
    index.update('new', b(30, 30, 5, 5));
    index.remove('kept');
    expect(index.search(b(-1, -1, 50, 50))).toEqual(['new']);
  });
});
