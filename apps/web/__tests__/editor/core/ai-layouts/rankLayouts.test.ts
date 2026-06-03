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
  it('ranks the better-aligned candidate first when both are equally dissimilar from the original', () => {
    // Original: two boxes stacked, both 200 wide starting at x=0.
    const original = bounds({
      a: box(0, 0, 200, 50),
      b: box(0, 100, 200, 50),
    });

    // A: perfectly edge-aligned — both boxes share left/right/width, only y differs.
    // Moved far from original (shifted right + down) so it's clearly not an echo.
    const aligned = candidate(
      'aligned',
      bounds({
        a: box(150, 300, 200, 50),
        b: box(150, 400, 200, 50),
      }),
    );

    // B: same two boxes, same center-of-mass shift as A (so dissimilarity-from-original
    // matches A exactly), but raggedly offset from each other — no shared edges.
    // a shifted +75 / -75 from A's a; b shifted -75 / +75 from A's b → mean center
    // displacement vs original is identical to A, but the two boxes no longer align.
    const ragged = candidate(
      'ragged',
      bounds({
        a: box(225, 225, 200, 50),
        b: box(75, 475, 200, 50),
      }),
    );

    const ranked = rankLayouts([ragged, aligned], original, FRAME_W, FRAME_H);

    expect(ranked.map((o) => o.strategyName)).toContain('aligned');
    expect(ranked[0]?.strategyName).toBe('aligned');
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

    // dupB: near-identical to dupA (sub-pixel jitter) → within DUP_EPS of dupA,
    // but far from original. Slightly worse alignment so dupA wins the tie-break
    // and is kept; dupB is dropped as a near-dup.
    const dupB = candidate(
      'dupB',
      bounds({
        a: box(180.1, 300.2, 150, 60),
        b: box(180.3, 400.1, 150, 60),
      }),
    );

    const ranked = rankLayouts([dupA, dupB], original, FRAME_W, FRAME_H);
    const names = ranked.map((o) => o.strategyName);

    expect(ranked).toHaveLength(1);
    expect(names).toContain('dupA');
    expect(names).not.toContain('dupB');
  });

  it('returns all distinct, well-separated candidates in ranked order', () => {
    const original = bounds({
      a: box(0, 0, 200, 50),
      b: box(0, 100, 200, 50),
    });

    // Three distinct layouts, each pairwise far apart and far from original.
    // c1: perfectly aligned + most dissimilar from original → should lead.
    const c1 = candidate(
      'c1',
      bounds({
        a: box(150, 450, 250, 90),
        b: box(150, 550, 250, 90),
      }),
    );
    // c2: aligned, moderately dissimilar.
    const c2 = candidate(
      'c2',
      bounds({
        a: box(80, 250, 180, 60),
        b: box(80, 330, 180, 60),
      }),
    );
    // c3: aligned, least dissimilar (but still well past the echo threshold).
    const c3 = candidate(
      'c3',
      bounds({
        a: box(20, 60, 200, 50),
        b: box(20, 160, 200, 50),
      }),
    );

    const ranked = rankLayouts([c3, c1, c2], original, FRAME_W, FRAME_H);

    expect(ranked).toHaveLength(3);
    // Most dissimilar-from-original + well-aligned leads.
    expect(ranked[0]?.strategyName).toBe('c1');
    expect(ranked.map((o) => o.strategyName).sort()).toEqual(['c1', 'c2', 'c3']);
  });
});
