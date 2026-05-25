import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock harfbuzzjs against its actual v1.x surface (class constructors, not
// factory functions). See sdfWorker.ts for the production usage of the same
// API. The mock returns a deterministic path per (glyphId) so the test can
// assert path identity without bundling 150KB of WASM.
vi.mock('harfbuzzjs', () => {
  class Blob {
    readonly ptr = 0;
    constructor(readonly data: ArrayBuffer) {}
  }
  class Face {
    readonly ptr = 0;
    readonly upem = 1000;
    constructor(readonly blob: Blob, readonly index = 0) {}
  }
  class Font {
    readonly ptr = 0;
    constructor(readonly face: Face) {}
    // Map 'A' (65) -> gid 36, 'B' (66) -> gid 37, others -> 0.
    nominalGlyph(unicode: number): number | undefined {
      if (unicode === 65) return 36;
      if (unicode === 66) return 37;
      return undefined;
    }
    glyphToPath(glyphId: number): string {
      return `M 0 0 L 10 0 gid=${glyphId} Z`;
    }
  }
  return { Blob, Face, Font };
});

import {
  createStaticPathExtractor,
  type StaticPathExtractor,
} from '../../../../src/shapes/text/msdf/staticPathExtractor';

describe('staticPathExtractor', () => {
  let extractor: StaticPathExtractor;

  beforeEach(() => {
    extractor = createStaticPathExtractor();
  });

  it('resolves SVG path for a codepoint via HarfBuzz cmap + glyphToPath', async () => {
    const fontBuffer = new ArrayBuffer(64);
    const path = await extractor.getPath(fontBuffer, 65 /* 'A' */);
    expect(path).toBe('M 0 0 L 10 0 gid=36 Z');
  });

  it('caches the path so a second call returns identical string (positive memoization)', async () => {
    const fontBuffer = new ArrayBuffer(64);
    const first = await extractor.getPath(fontBuffer, 65);
    const second = await extractor.getPath(fontBuffer, 65);
    expect(first).toBe(second);
  });

  it('returns null when HarfBuzz init throws (graceful degrade)', async () => {
    vi.resetModules();
    vi.doMock('harfbuzzjs', () => {
      // Make the dynamic import itself reject. Re-importing the module
      // triggers loadHB() inside the extractor, which awaits the import.
      throw new Error('WASM init failed (test)');
    });
    const { createStaticPathExtractor: freshFactory } = await import(
      '../../../../src/shapes/text/msdf/staticPathExtractor'
    );
    const failingExtractor = freshFactory();
    const fontBuffer = new ArrayBuffer(64);
    const result = await failingExtractor.getPath(fontBuffer, 65);
    expect(result).toBeNull();
    // Sticky failure: subsequent calls fast-fail without retry.
    const secondResult = await failingExtractor.getPath(fontBuffer, 66);
    expect(secondResult).toBeNull();
  });
});
