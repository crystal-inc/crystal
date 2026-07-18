import { describe, it, expect } from 'vitest';
import {
  type StrokeWeight,
  uniformStrokeWeight,
  perSideStrokeWeight,
  strokeScalarWidth,
  strokeWeightEdge,
  expandStrokeWeight,
  collapseStrokeWeight,
  withStrokeWeightEdge,
  mapStrokeWeight,
  cloneStrokeWeight,
  strokeWeightsEqual,
  isValidStrokeWeight,
  parseStrokeWeight,
} from '../../src/index';

const PER_SIDE: StrokeWeight = {
  kind: 'per-side',
  values: { top: 1, right: 2, bottom: 3, left: 4 },
};

describe('StrokeWeight construction', () => {
  it('uniformStrokeWeight builds the uniform variant', () => {
    expect(uniformStrokeWeight(2)).toEqual({ kind: 'uniform', value: 2 });
  });

  it('perSideStrokeWeight builds the per-side variant and copies values', () => {
    const values = { top: 1, right: 2, bottom: 3, left: 4 };
    const w = perSideStrokeWeight(values);
    expect(w).toEqual({ kind: 'per-side', values });
    if (w.kind === 'per-side') expect(w.values).not.toBe(values); // defensive copy
  });
});

describe('strokeScalarWidth (the scalar reducer for bounds / outset / snapping)', () => {
  it('uniform → its value', () => {
    expect(strokeScalarWidth(uniformStrokeWeight(5))).toBe(5);
  });

  it('per-side → the MAX side (largest painted reach)', () => {
    expect(strokeScalarWidth(PER_SIDE)).toBe(4);
  });
});

describe('strokeWeightEdge (per-edge access)', () => {
  it('uniform returns its value for every edge', () => {
    const w = uniformStrokeWeight(7);
    expect(strokeWeightEdge(w, 'top')).toBe(7);
    expect(strokeWeightEdge(w, 'left')).toBe(7);
  });

  it('per-side returns the addressed edge', () => {
    expect(strokeWeightEdge(PER_SIDE, 'top')).toBe(1);
    expect(strokeWeightEdge(PER_SIDE, 'right')).toBe(2);
    expect(strokeWeightEdge(PER_SIDE, 'bottom')).toBe(3);
    expect(strokeWeightEdge(PER_SIDE, 'left')).toBe(4);
  });
});

describe('uniform <-> per-side conversion (one explicit op each way)', () => {
  it('expand copies uniform to all sides', () => {
    expect(expandStrokeWeight(uniformStrokeWeight(3))).toEqual({
      kind: 'per-side',
      values: { top: 3, right: 3, bottom: 3, left: 3 },
    });
  });

  it('expand copies (not aliases) an already per-side weight', () => {
    const expanded = expandStrokeWeight(PER_SIDE);
    expect(expanded).toEqual(PER_SIDE);
    expect(expanded.values).not.toBe(PER_SIDE.values);
  });

  it('collapse folds per-side → uniform ONLY when all four are equal', () => {
    expect(collapseStrokeWeight(perSideStrokeWeight({ top: 2, right: 2, bottom: 2, left: 2 }))).toEqual(
      uniformStrokeWeight(2),
    );
  });

  it('collapse leaves an unequal per-side weight untouched', () => {
    expect(collapseStrokeWeight(PER_SIDE)).toEqual(PER_SIDE);
  });

  it('collapse is a no-op on a uniform weight', () => {
    expect(collapseStrokeWeight(uniformStrokeWeight(1))).toEqual(uniformStrokeWeight(1));
  });
});

describe('withStrokeWeightEdge (stable edge-field write)', () => {
  it('sets one edge on a per-side weight, preserving the others', () => {
    expect(withStrokeWeightEdge(PER_SIDE, 'right', 9)).toEqual({
      kind: 'per-side',
      values: { top: 1, right: 9, bottom: 3, left: 4 },
    });
  });

  it('expands a uniform weight first, then sets the edge', () => {
    expect(withStrokeWeightEdge(uniformStrokeWeight(2), 'top', 5)).toEqual({
      kind: 'per-side',
      values: { top: 5, right: 2, bottom: 2, left: 2 },
    });
  });

  it('does not mutate the input', () => {
    const input = perSideStrokeWeight({ top: 1, right: 1, bottom: 1, left: 1 });
    withStrokeWeightEdge(input, 'top', 9);
    expect(input).toEqual(perSideStrokeWeight({ top: 1, right: 1, bottom: 1, left: 1 }));
  });
});

describe('mapStrokeWeight', () => {
  it('maps the single value of a uniform weight', () => {
    expect(mapStrokeWeight(uniformStrokeWeight(2), (v) => v * 3)).toEqual(uniformStrokeWeight(6));
  });

  it('maps every side of a per-side weight', () => {
    expect(mapStrokeWeight(PER_SIDE, (v) => v + 10)).toEqual({
      kind: 'per-side',
      values: { top: 11, right: 12, bottom: 13, left: 14 },
    });
  });
});

describe('cloneStrokeWeight', () => {
  it('deep-copies a per-side weight (no shared values reference)', () => {
    const c = cloneStrokeWeight(PER_SIDE);
    expect(c).toEqual(PER_SIDE);
    if (c.kind === 'per-side') expect(c.values).not.toBe(PER_SIDE.values);
  });

  it('copies a uniform weight', () => {
    expect(cloneStrokeWeight(uniformStrokeWeight(4))).toEqual(uniformStrokeWeight(4));
  });
});

describe('strokeWeightsEqual', () => {
  it('equal uniforms', () => {
    expect(strokeWeightsEqual(uniformStrokeWeight(2), uniformStrokeWeight(2))).toBe(true);
  });
  it('different uniforms', () => {
    expect(strokeWeightsEqual(uniformStrokeWeight(2), uniformStrokeWeight(3))).toBe(false);
  });
  it('kinds never compare equal (uniform 2 vs all-2 per-side)', () => {
    expect(
      strokeWeightsEqual(uniformStrokeWeight(2), perSideStrokeWeight({ top: 2, right: 2, bottom: 2, left: 2 })),
    ).toBe(false);
  });
  it('equal per-sides', () => {
    expect(strokeWeightsEqual(PER_SIDE, cloneStrokeWeight(PER_SIDE))).toBe(true);
  });
  it('per-sides differing on one edge', () => {
    expect(strokeWeightsEqual(PER_SIDE, withStrokeWeightEdge(PER_SIDE, 'top', 99))).toBe(false);
  });
});

describe('isValidStrokeWeight (finite, non-negative on every edge)', () => {
  it('accepts valid uniform + per-side', () => {
    expect(isValidStrokeWeight(uniformStrokeWeight(0))).toBe(true);
    expect(isValidStrokeWeight(PER_SIDE)).toBe(true);
  });
  it('rejects negative / NaN / Infinity uniform', () => {
    expect(isValidStrokeWeight(uniformStrokeWeight(-1))).toBe(false);
    expect(isValidStrokeWeight(uniformStrokeWeight(NaN))).toBe(false);
    expect(isValidStrokeWeight(uniformStrokeWeight(Infinity))).toBe(false);
  });
  it('rejects a per-side weight with any invalid edge', () => {
    expect(isValidStrokeWeight(perSideStrokeWeight({ top: 1, right: -1, bottom: 1, left: 1 }))).toBe(false);
    expect(isValidStrokeWeight(perSideStrokeWeight({ top: 1, right: NaN, bottom: 1, left: 1 }))).toBe(false);
  });
});

describe('parseStrokeWeight (untrusted decode → the ONE normalized shape or null)', () => {
  it('round-trips a valid uniform weight', () => {
    expect(parseStrokeWeight({ kind: 'uniform', value: 2 })).toEqual(uniformStrokeWeight(2));
  });
  it('round-trips a valid per-side weight', () => {
    expect(parseStrokeWeight({ kind: 'per-side', values: { top: 1, right: 2, bottom: 3, left: 4 } })).toEqual(PER_SIDE);
  });
  it('rejects a bare number (no legacy width compat)', () => {
    expect(parseStrokeWeight(2)).toBeNull();
  });
  it('rejects null / undefined / wrong kind', () => {
    expect(parseStrokeWeight(null)).toBeNull();
    expect(parseStrokeWeight(undefined)).toBeNull();
    expect(parseStrokeWeight({ kind: 'bogus', value: 1 })).toBeNull();
  });
  it('rejects a corrupt (NaN / negative / missing edge) weight — never NaN, never clamp', () => {
    expect(parseStrokeWeight({ kind: 'uniform', value: NaN })).toBeNull();
    expect(parseStrokeWeight({ kind: 'uniform', value: -3 })).toBeNull();
    expect(parseStrokeWeight({ kind: 'per-side', values: { top: 1, right: 2, bottom: 3 } })).toBeNull();
    expect(parseStrokeWeight({ kind: 'per-side', values: { top: 1, right: 2, bottom: 3, left: NaN } })).toBeNull();
  });
});
