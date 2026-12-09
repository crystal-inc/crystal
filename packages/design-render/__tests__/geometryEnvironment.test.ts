import { describe, expect, it } from 'vitest';
import { createRendererGeometryEnvironment } from '../src/geometryEnvironment';

describe('renderer geometry environment', () => {
  const environment = createRendererGeometryEnvironment([]);

  it('segments graphemes at code-point boundaries (surrogate pairs stay whole)', () => {
    expect(environment.segmentGraphemes('a😀b')).toEqual([0, 1, 3]);
  });

  it('orders ids by UTF-16 code units, not by locale', () => {
    expect(['b', 'B', 'a'].sort(environment.compareCodeUnits)).toEqual([
      'B',
      'a',
      'b',
    ]);
  });

  it('never substitutes a fallback font for a run', () => {
    const runs = [
      { start: 0, end: 3, fontFamily: 'Inter' },
    ] as unknown as Parameters<
      typeof environment.resolveFontCoverageFallback
    >[0];
    expect(environment.resolveFontCoverageFallback(runs)).toEqual(runs);
  });
});
