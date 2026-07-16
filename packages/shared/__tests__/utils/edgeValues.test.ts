import { describe, it, expect } from 'vitest';
import {
  EDGE_KEYS,
  type EdgeValues,
  uniformEdges,
  mapEdges,
  edgeValuesEqual,
} from '../../src/index';

describe('EdgeValues', () => {
  it('EDGE_KEYS is the canonical top/right/bottom/left order', () => {
    expect(EDGE_KEYS).toEqual(['top', 'right', 'bottom', 'left']);
  });

  it('uniformEdges copies one value to all four sides', () => {
    expect(uniformEdges(3)).toEqual({ top: 3, right: 3, bottom: 3, left: 3 });
  });

  it('uniformEdges works for any T (dependency-neutral generic)', () => {
    const s: EdgeValues<string> = uniformEdges('x');
    expect(s).toEqual({ top: 'x', right: 'x', bottom: 'x', left: 'x' });
  });

  it('mapEdges transforms every side independently', () => {
    const edges: EdgeValues<number> = { top: 1, right: 2, bottom: 3, left: 4 };
    expect(mapEdges(edges, (v) => v * 10)).toEqual({ top: 10, right: 20, bottom: 30, left: 40 });
  });

  describe('edgeValuesEqual', () => {
    it('is true for structurally equal edges (default Object.is)', () => {
      expect(edgeValuesEqual({ top: 1, right: 2, bottom: 3, left: 4 }, { top: 1, right: 2, bottom: 3, left: 4 })).toBe(true);
    });

    it('is false when any single side differs', () => {
      for (const edge of EDGE_KEYS) {
        const a: EdgeValues<number> = { top: 1, right: 1, bottom: 1, left: 1 };
        const b: EdgeValues<number> = { ...a, [edge]: 9 };
        expect(edgeValuesEqual(a, b)).toBe(false);
      }
    });

    it('accepts a custom comparator', () => {
      const a: EdgeValues<{ n: number }> = uniformEdges({ n: 1 });
      const b: EdgeValues<{ n: number }> = uniformEdges({ n: 1 });
      expect(edgeValuesEqual(a, b)).toBe(false); // distinct object refs, Object.is
      expect(edgeValuesEqual(a, b, (x, y) => x.n === y.n)).toBe(true);
    });
  });
});
