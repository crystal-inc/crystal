// packages/renderer/__tests__/core/lod.test.ts
import { describe, it, expect } from 'vitest';
import { quantizeZoom, lodFlagsFor, nextLodFlags, LOD_LADDER } from '../../src/core/lod';
import {
  LOD_SHADOWS,
  LOD_HIDE_TEXT,
  LOD_SOLID_FILLS,
  LOD_MIN_LABEL,
} from '../../src/config';

describe('quantizeZoom', () => {
  it('snaps a scale to the ladder step it falls into', () => {
    // Each ladder value maps to itself.
    for (const step of LOD_LADDER) {
      expect(quantizeZoom(step)).toBe(step);
    }
  });

  it('is idempotent within a band (same step for any scale in the band)', () => {
    // Anything in [1, 2) lands on the 1 step.
    expect(quantizeZoom(1)).toBe(1);
    expect(quantizeZoom(1.3)).toBe(1);
    expect(quantizeZoom(1.99)).toBe(1);
    expect(quantizeZoom(quantizeZoom(1.3))).toBe(quantizeZoom(1.3));

    // Anything in [0.5, 1) lands on 0.5.
    expect(quantizeZoom(0.5)).toBe(0.5);
    expect(quantizeZoom(0.75)).toBe(0.5);
    expect(quantizeZoom(0.99)).toBe(0.5);

    // Anything in [2, 4) lands on 2.
    expect(quantizeZoom(2)).toBe(2);
    expect(quantizeZoom(3.5)).toBe(2);
  });

  it('clamps below the smallest ladder step to the smallest step', () => {
    expect(quantizeZoom(0.05)).toBe(LOD_LADDER[0]);
    expect(quantizeZoom(0.0001)).toBe(LOD_LADDER[0]);
  });

  it('clamps above the largest ladder step to the largest step', () => {
    const top = LOD_LADDER[LOD_LADDER.length - 1]!;
    expect(quantizeZoom(top)).toBe(top);
    expect(quantizeZoom(top * 10)).toBe(top);
  });

  it('guards against non-finite / non-positive input', () => {
    expect(quantizeZoom(0)).toBe(LOD_LADDER[0]);
    expect(quantizeZoom(-1)).toBe(LOD_LADDER[0]);
    expect(quantizeZoom(Number.NaN)).toBe(LOD_LADDER[0]);
    expect(quantizeZoom(Number.POSITIVE_INFINITY)).toBe(LOD_LADDER[LOD_LADDER.length - 1]);
  });
});

describe('lodFlagsFor', () => {
  it('at 1.0 (normal zoom) everything is ON', () => {
    const f = lodFlagsFor(1);
    expect(f).toEqual({
      showText: true,
      showShadows: true,
      solidFills: false,
      showContainerLabels: true,
    });
  });

  it('at the upper-normal range (0.5–2) appearance is unchanged (everything ON)', () => {
    for (const s of [0.5, 0.75, 1, 1.5, 2]) {
      const f = lodFlagsFor(s);
      expect(f.showShadows).toBe(true);
      expect(f.showText).toBe(true);
      expect(f.solidFills).toBe(false);
      expect(f.showContainerLabels).toBe(true);
    }
  });

  it('shadows turn off below LOD_SHADOWS', () => {
    expect(lodFlagsFor(LOD_SHADOWS).showShadows).toBe(true);
    expect(lodFlagsFor(LOD_SHADOWS - 0.01).showShadows).toBe(false);
    expect(lodFlagsFor(0.2).showShadows).toBe(false);
  });

  it('gradients flatten to solid below LOD_SOLID_FILLS', () => {
    expect(lodFlagsFor(LOD_SOLID_FILLS).solidFills).toBe(false);
    expect(lodFlagsFor(LOD_SOLID_FILLS - 0.01).solidFills).toBe(true);
    expect(lodFlagsFor(0.2).solidFills).toBe(true);
  });

  it('container labels hide below LOD_MIN_LABEL', () => {
    expect(lodFlagsFor(LOD_MIN_LABEL).showContainerLabels).toBe(true);
    expect(lodFlagsFor(LOD_MIN_LABEL - 0.01).showContainerLabels).toBe(false);
  });

  it('text only hides when VERY far out (below LOD_HIDE_TEXT)', () => {
    expect(lodFlagsFor(LOD_HIDE_TEXT).showText).toBe(true);
    expect(lodFlagsFor(0.05).showText).toBe(false);
    // At 0.2 (labels already hidden) text is still ON — conservative.
    expect(lodFlagsFor(0.2).showText).toBe(true);
  });
});

describe('nextLodFlags (per-threshold hysteresis)', () => {
  it('with no previous flags, returns the bare lodFlagsFor(scale)', () => {
    expect(nextLodFlags(null, 1)).toEqual(lodFlagsFor(1));
    expect(nextLodFlags(null, 0.15)).toEqual(lodFlagsFor(0.15));
  });

  it('does NOT flip a flag while the scale jitters within its threshold dead-band', () => {
    // Shadow threshold is 0.25; the dead-band is [0.2375, 0.2625].
    // Start ON (scale above threshold), then oscillate across 0.25.
    let flags = lodFlagsFor(0.26); // shadows ON
    expect(flags.showShadows).toBe(true);
    for (const s of [0.255, 0.245, 0.26, 0.24, 0.2525]) {
      flags = nextLodFlags(flags, s);
      // All within the dead-band → shadows stay ON every frame.
      expect(flags.showShadows).toBe(true);
    }
  });

  it('DOES flip a flag once the scale clears the dead-band (turning OFF)', () => {
    const prev = lodFlagsFor(0.26); // shadows ON
    // Well below threshold·(1−H)=0.2375 → shadows turn OFF.
    expect(nextLodFlags(prev, 0.2).showShadows).toBe(false);
  });

  it('turning a flag back ON requires clearing the upper edge of the dead-band', () => {
    const prev = lodFlagsFor(0.2); // shadows OFF (below 0.25)
    // Just above the bare threshold but inside the dead-band — stays OFF.
    expect(nextLodFlags(prev, 0.255).showShadows).toBe(false);
    // Above threshold·(1+H)=0.2625 → turns back ON.
    expect(nextLodFlags(prev, 0.27).showShadows).toBe(true);
  });

  it('solidFills (a below-threshold flag) also has hysteresis', () => {
    // solidFills is ON below LOD_SOLID_FILLS (0.35).
    const onBelow = lodFlagsFor(0.3);
    expect(onBelow.solidFills).toBe(true);
    // Just above 0.35 but inside the dead-band → solidFills stays ON.
    expect(nextLodFlags(onBelow, 0.355).solidFills).toBe(true);
    // Clearly above the upper edge → solidFills turns OFF (gradient restored).
    expect(nextLodFlags(onBelow, 0.4).solidFills).toBe(false);
  });

  it('at normal zoom (1.0) all flags settle to full detail regardless of prev', () => {
    expect(nextLodFlags(lodFlagsFor(0.1), 1)).toEqual(lodFlagsFor(1));
  });
});
