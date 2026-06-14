import { describe, it, expect, afterEach } from 'vitest';
import type { LayoutResult } from '../../src/shapes/text/types';
import {
  setActiveTextLayoutSource,
  getActiveTextLayoutSource,
  resolveLayoutSnapshotFromSource,
  resolveExtentsFromSource,
  type TextLayoutSource,
} from '../../src/render-core/activeTextLayoutSource';

const EMPTY_LAYOUT: LayoutResult = {
  lines: [],
  truncated: false,
  writingMode: 'horizontal-tb',
  inlineSize: 42,
  blockSize: 19,
};

afterEach(() => {
  // Module-level singleton — reset between tests so leakage can't mask a bug.
  setActiveTextLayoutSource(null);
});

describe('activeTextLayoutSource — registration', () => {
  it('starts with no source (PixiJS backend)', () => {
    expect(getActiveTextLayoutSource()).toBeNull();
    expect(resolveLayoutSnapshotFromSource('n1')).toBeNull();
    expect(resolveExtentsFromSource('n1')).toBeNull();
  });

  it('registers and clears a source', () => {
    const source: TextLayoutSource = {
      getLayoutSnapshot: () => EMPTY_LAYOUT,
      getExtents: () => ({ width: 42, height: 19 }),
    };
    setActiveTextLayoutSource(source);
    expect(getActiveTextLayoutSource()).toBe(source);

    setActiveTextLayoutSource(null);
    expect(getActiveTextLayoutSource()).toBeNull();
  });
});

describe('resolveLayoutSnapshotFromSource — read-back-first', () => {
  it('returns null when no source is registered', () => {
    expect(resolveLayoutSnapshotFromSource('n1')).toBeNull();
  });

  it('returns the source snapshot when the source hits', () => {
    setActiveTextLayoutSource({
      getLayoutSnapshot: (id) => (id === 'n1' ? EMPTY_LAYOUT : null),
      getExtents: () => null,
    });
    expect(resolveLayoutSnapshotFromSource('n1')).toBe(EMPTY_LAYOUT);
  });

  it('returns null when the source MISSES (render-before-read race)', () => {
    // The race: a source IS registered (fork active) but the node hasn't been
    // laid out by render-core's render pre-pass this frame → null → the caller
    // must fall back to in-thread layout.
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => null,
      getExtents: () => null,
    });
    expect(resolveLayoutSnapshotFromSource('n1')).toBeNull();
  });
});

describe('resolveExtentsFromSource — read-back-first', () => {
  it('returns null when no source is registered', () => {
    expect(resolveExtentsFromSource('n1')).toBeNull();
  });

  it('returns the source extents when the source hits', () => {
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => null,
      getExtents: (id) => (id === 'n1' ? { width: 80, height: 24 } : null),
    });
    expect(resolveExtentsFromSource('n1')).toEqual({ width: 80, height: 24 });
  });

  it('returns null when the source MISSES (race)', () => {
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => null,
      getExtents: () => null,
    });
    expect(resolveExtentsFromSource('n1')).toBeNull();
  });
});
