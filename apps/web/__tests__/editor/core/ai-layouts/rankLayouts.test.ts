import { describe, it, expect } from 'vitest';
import type { AltLayoutOption } from '@repo/ai/experiments/alt-layouts';
import {
  rankLayouts,
  type LayoutCandidate,
  type RankBox,
} from '@/features/editor/core/ai-layouts/rankLayouts';

const FRAME_W = 400;
const FRAME_H = 600;

/** A leaf option carrying just enough to satisfy AltLayoutOption. */
const option = (strategyName: string): AltLayoutOption => ({
  strategyName,
  tree: { kind: 'leaf', id: 'root', size: 'fixed' },
});

const box = (x: number, y: number, width: number, height: number): RankBox => ({
  x,
  y,
  width,
  height,
});

const bounds = (entries: Record<string, RankBox>): ReadonlyMap<string, RankBox> =>
  new Map(Object.entries(entries));

const candidate = (
  name: string,
  b: ReadonlyMap<string, RankBox>,
): LayoutCandidate => ({ option: option(name), bounds: b });

describe('rankLayouts', () => {
  it('ranks the better-aligned candidate first when balance and dissimilarity tie', () => {
    // Original: symmetric 2x2 grid (centers (100,150),(300,150),(100,450),(300,450)),
    // boxes 100x40. Symmetric about the frame center → balanced.
    const original = bounds({
      a: box(50, 130, 100, 40),
      b: box(250, 130, 100, 40),
      c: box(50, 430, 100, 40),
      d: box(250, 430, 100, 40),
    });

    // aligned: a clean inner grid, symmetric about the frame center. balanceCost = 0,
    // alignmentCost = 0 (boxes share column/row edges), dissimilarity-from-original 0.0729.
    const aligned = candidate(
      'aligned',
      bounds({
        a: box(100, 230, 100, 40),
        b: box(200, 230, 100, 40),
        c: box(100, 330, 100, 40),
        d: box(200, 330, 100, 40),
      }),
    );

    // ragged: same boxes scattered so no edges line up (higher alignmentCost), but mass
    // stays symmetric across both axes (balanceCost = 0) and each box's center displacement
    // from the original is tuned so the mean dissimilarity is identical to `aligned`
    // (0.0729). Only alignment differs, so `aligned` must rank first.
    const ragged = candidate(
      'ragged',
      bounds({
        a: box(149, 326, 100, 40),
        b: box(249, 134, 100, 40),
        c: box(51, 234, 100, 40),
        d: box(151, 426, 100, 40),
      }),
    );

    const ranked = rankLayouts([ragged, aligned], original, FRAME_W, FRAME_H);

    expect(ranked.map((o) => o.strategyName)).toContain('aligned');
    expect(ranked[0]?.strategyName).toBe('aligned');
  });

  it('ranks the visually balanced candidate first when alignment and dissimilarity tie', () => {
    // Original: symmetric 2x2 grid, boxes 100x40, balanced about the frame center.
    const original = bounds({
      a: box(50, 130, 100, 40),
      b: box(250, 130, 100, 40),
      c: box(50, 430, 100, 40),
      d: box(250, 430, 100, 40),
    });

    // balanced: a tight grid centred on the frame centre — mass even across both axes
    // (balanceCost = 0), aligned grid (alignmentCost = 0), dissimilarity-from-original 0.0917.
    const balanced = candidate(
      'balanced',
      bounds({
        a: box(132, 227, 100, 40),
        b: box(168, 227, 100, 40),
        c: box(132, 333, 100, 40),
        d: box(168, 333, 100, 40),
      }),
    );

    // lopsided: the SAME clean grid (alignmentCost = 0) but shifted bodily into the
    // top-left quadrant so ALL mass piles there (balanceCost = 1). The grid spread is
    // tuned so its dissimilarity-from-original equals `balanced` exactly (0.0917). Only
    // balance differs, so `balanced` must rank first.
    const lopsided = candidate(
      'lopsided',
      bounds({
        a: box(10, 100, 100, 40),
        b: box(130, 100, 100, 40),
        c: box(10, 260, 100, 40),
        d: box(130, 260, 100, 40),
      }),
    );

    const ranked = rankLayouts([lopsided, balanced], original, FRAME_W, FRAME_H);

    expect(ranked.map((o) => o.strategyName)).toContain('balanced');
    expect(ranked[0]?.strategyName).toBe('balanced');
  });

  it('drops a candidate that is essentially the original, keeps a genuinely different one', () => {
    const original = bounds({
      a: box(0, 0, 200, 50),
      b: box(0, 100, 200, 50),
    });

    // Echo: within ECHO_EPS of the original (sub-pixel jitter).
    const echo = candidate(
      'echo',
      bounds({
        a: box(0.2, 0.1, 200, 50),
        b: box(0, 100.3, 200, 50),
      }),
    );

    // Genuinely different layout.
    const different = candidate(
      'different',
      bounds({
        a: box(50, 200, 300, 80),
        b: box(50, 320, 300, 80),
      }),
    );

    const ranked = rankLayouts([echo, different], original, FRAME_W, FRAME_H);
    const names = ranked.map((o) => o.strategyName);

    expect(names).not.toContain('echo');
    expect(names).toContain('different');
  });

  it('floor: keeps ≥1 option when EVERY candidate is ~the original (never collapses a valid generation to nothing)', () => {
    // A frame already in its canonical layout (e.g. header / content / nav): the
    // model can only reproduce the stack, so every option is within ECHO_EPS of
    // the original. Without the floor both get echo-dropped → 0 → confusing
    // "nothing suggested" despite valid model output.
    const original = bounds({
      a: box(0, 0, 200, 50),
      b: box(0, 100, 200, 50),
    });
    const echo1 = candidate('echo1', bounds({ a: box(0.2, 0.1, 200, 50), b: box(0, 100.3, 200, 50) }));
    const echo2 = candidate('echo2', bounds({ a: box(0, 0.4, 200, 50), b: box(0.1, 100, 200, 50) }));

    const ranked = rankLayouts([echo1, echo2], original, FRAME_W, FRAME_H);
    expect(ranked.length).toBeGreaterThanOrEqual(1);
  });

  it('drops a near-duplicate of an already-kept candidate', () => {
    const original = bounds({
      a: box(0, 0, 200, 50),
      b: box(0, 100, 200, 50),
    });

    // dupA: far from original, well aligned.
    const dupA = candidate(
      'dupA',
      bounds({
        a: box(180, 300, 150, 60),
        b: box(180, 400, 150, 60),
      }),
    );

    // dupB: a near-duplicate of dupA (pairwise dissimilarity ~0.01, well inside DUP_EPS)
    // but staggered so its two boxes no longer share a left edge → strictly worse
    // alignmentCost. dupA therefore ranks ahead and is kept; dupB is dropped as a near-dup.
    const dupB = candidate(
      'dupB',
      bounds({
        a: box(200, 300, 150, 60),
        b: box(160, 400, 150, 60),
      }),
    );

    const ranked = rankLayouts([dupA, dupB], original, FRAME_W, FRAME_H);
    const names = ranked.map((o) => o.strategyName);

    expect(ranked).toHaveLength(1);
    expect(names).toContain('dupA');
    expect(names).not.toContain('dupB');
  });

  it('collapses two merely-similar candidates under the stricter DUP_EPS', () => {
    const original = bounds({
      a: box(0, 0, 200, 50),
      b: box(0, 100, 200, 50),
    });

    // s1 and s2 are both far from the original (not echoes) and SIMILAR to each other:
    // their pairwise dissimilarity is ~0.04 — above the old 0.02 dedup threshold (both
    // would have survived) but below the stricter new 0.06, so only one survives.
    const s1 = candidate(
      's1',
      bounds({
        a: box(100, 300, 200, 80),
        b: box(100, 400, 200, 80),
      }),
    );
    const s2 = candidate(
      's2',
      bounds({
        a: box(140, 336, 200, 80),
        b: box(140, 436, 200, 80),
      }),
    );

    const ranked = rankLayouts([s1, s2], original, FRAME_W, FRAME_H);

    expect(ranked).toHaveLength(1);
  });

  it('returns all distinct, well-separated candidates in ranked order', () => {
    // Original: symmetric 2x2 grid (centers (100,150),(300,150),(100,450),(300,450)).
    const original = bounds({
      a: box(50, 130, 100, 40),
      b: box(250, 130, 100, 40),
      c: box(50, 430, 100, 40),
      d: box(250, 430, 100, 40),
    });

    // Three balance-neutral, equally-aligned symmetric grids at increasing dissimilarity
    // from the original (all balanceCost = 0, all alignmentCost = 0). Pairwise distances
    // all exceed DUP_EPS so none collapse; only diversity decides the order.
    // c1: tight cluster of large boxes → most dissimilar → leads.
    const c1 = candidate(
      'c1',
      bounds({
        a: box(40, 185, 260, 150),
        b: box(100, 185, 260, 150),
        c: box(40, 265, 260, 150),
        d: box(100, 265, 260, 150),
      }),
    );
    // c2: medium grid, moderately dissimilar.
    const c2 = candidate(
      'c2',
      bounds({
        a: box(45, 150, 180, 100),
        b: box(175, 150, 180, 100),
        c: box(45, 350, 180, 100),
        d: box(175, 350, 180, 100),
      }),
    );
    // c3: gentle inward shift → least dissimilar (but still well past the echo threshold).
    const c3 = candidate(
      'c3',
      bounds({
        a: box(45, 120, 120, 60),
        b: box(235, 120, 120, 60),
        c: box(45, 420, 120, 60),
        d: box(235, 420, 120, 60),
      }),
    );

    const ranked = rankLayouts([c3, c1, c2], original, FRAME_W, FRAME_H);

    expect(ranked).toHaveLength(3);
    // Most dissimilar-from-original leads.
    expect(ranked[0]?.strategyName).toBe('c1');
    expect(ranked.map((o) => o.strategyName).sort()).toEqual(['c1', 'c2', 'c3']);
  });
});
