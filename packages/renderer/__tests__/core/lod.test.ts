// packages/renderer/__tests__/core/lod.test.ts
import { describe, it, expect } from 'vitest';
import {
  quantizeZoom,
  lodFlagsFor,
  nextLodFlags,
  LOD_LADDER,
} from '../../src/core/lod';
import {
  LOD_SHADOWS,
  LOD_HIDE_TEXT,
  LOD_SOLID_FILLS,
  LOD_MIN_LABEL,
} from '../../src/config';

describe('quantizeZoom', () => {
  it('keeps ladder values and floors scales within each sampled band', () => {
    for (const step of LOD_LADDER) {
      expect(quantizeZoom(step)).toBe(step);
    }
    for (const [scale, step] of [
      [1, 1],
      [1.3, 1],
      [1.99, 1],
      [0.5, 0.5],
      [0.75, 0.5],
      [0.99, 0.5],
      [2, 2],
      [3.5, 2],
    ] as const) {
      const snapped = quantizeZoom(scale);
      expect(snapped, String(scale)).toBe(step);
      expect(quantizeZoom(snapped)).toBe(snapped);
    }
  });

  it('clamps both ends of the ladder and guards invalid input', () => {
    const bottom = LOD_LADDER[0];
    const top = LOD_LADDER[LOD_LADDER.length - 1]!;
    for (const scale of [0.05, 0.0001, 0, -1, Number.NaN]) {
      expect(quantizeZoom(scale), String(scale)).toBe(bottom);
    }
    for (const scale of [top, top * 10, Number.POSITIVE_INFINITY]) {
      expect(quantizeZoom(scale), String(scale)).toBe(top);
    }
  });
});

it('derives the exact detail flags at normal zoom and each individual threshold', () => {
  const full = {
    showText: true,
    showShadows: true,
    solidFills: false,
    showContainerLabels: true,
  };
  for (const scale of [0.5, 0.75, 1, 1.5, 2]) {
    expect(lodFlagsFor(scale), String(scale)).toEqual(full);
  }

  expect(lodFlagsFor(LOD_SHADOWS).showShadows).toBe(true);
  expect(lodFlagsFor(LOD_SHADOWS - 0.01).showShadows).toBe(false);
  expect(lodFlagsFor(0.2).showShadows).toBe(false);

  expect(lodFlagsFor(LOD_SOLID_FILLS).solidFills).toBe(false);
  expect(lodFlagsFor(LOD_SOLID_FILLS - 0.01).solidFills).toBe(true);
  expect(lodFlagsFor(0.2).solidFills).toBe(true);

  expect(lodFlagsFor(LOD_MIN_LABEL).showContainerLabels).toBe(true);
  expect(lodFlagsFor(LOD_MIN_LABEL - 0.01).showContainerLabels).toBe(false);

  expect(lodFlagsFor(LOD_HIDE_TEXT).showText).toBe(true);
  expect(lodFlagsFor(0.05).showText).toBe(false);
  expect(lodFlagsFor(0.2).showText).toBe(true);
});

describe('nextLodFlags', () => {
  it('uses the bare flags on cold input and respects both sides of the shadow dead band', () => {
    expect(nextLodFlags(null, 1)).toEqual(lodFlagsFor(1));
    expect(nextLodFlags(null, 0.15)).toEqual(lodFlagsFor(0.15));

    // The dead band around the 0.25 threshold is [0.2375, 0.2625].
    let flags = lodFlagsFor(0.26);
    expect(flags.showShadows).toBe(true);
    for (const scale of [0.255, 0.245, 0.26, 0.24, 0.2525]) {
      flags = nextLodFlags(flags, scale);
      expect(flags.showShadows, String(scale)).toBe(true);
    }
    flags = nextLodFlags(flags, 0.2);
    expect(flags.showShadows).toBe(false);
    flags = nextLodFlags(flags, 0.255);
    expect(flags.showShadows).toBe(false);
    expect(nextLodFlags(flags, 0.27).showShadows).toBe(true);
  });

  it('applies inverse fill hysteresis and recovers full detail at normal zoom', () => {
    const below = lodFlagsFor(0.3);
    expect(below.solidFills).toBe(true);
    expect(nextLodFlags(below, 0.355).solidFills).toBe(true);
    expect(nextLodFlags(below, 0.4).solidFills).toBe(false);
    expect(nextLodFlags(lodFlagsFor(0.1), 1)).toEqual(lodFlagsFor(1));
  });
});
