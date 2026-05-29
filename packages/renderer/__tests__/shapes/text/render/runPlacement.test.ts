/**
 * Pins the shared run-placement walk used by all three TextShape consumers
 * (fill glyphs, decoration/list overlay, stroke placements).
 *
 * CORRECTNESS-CRITICAL: this single walk replaced three byte-identical copies
 * of the justify-slack distribution + the `runX` advance. If the math drifts,
 * strokes / underlines land at a different x than the painted glyphs. These
 * tests pin the exact x sequence the three consumers now share.
 */
import { describe, it, expect } from 'vitest';
import { forEachRunPlacement } from '../../../../src/shapes/text/render/runPlacement';
import type { LayoutLine, LayoutRun } from '../../../../src/shapes/text/types';

function run(inlineSize: number): LayoutRun {
  // Only `inlineSize` matters to the walk; the rest is type filler.
  return { inlineSize } as unknown as LayoutRun;
}

function line(runs: LayoutRun[], justifySlack: number): LayoutLine {
  return { runs, justifySlack } as unknown as LayoutLine;
}

/** Collect the (run x, run index) callback args into a flat tuple list. */
function walk(l: LayoutLine, lineStartX: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  forEachRunPlacement(l, lineStartX, (_run, runX, runIndex) => {
    out.push([runX, runIndex]);
  });
  return out;
}

describe('forEachRunPlacement', () => {
  it('advances by each run inlineSize, starting at lineStartX (no slack)', () => {
    const l = line([run(40), run(30), run(50)], 0);
    expect(walk(l, 10)).toEqual([
      [10, 0],
      [50, 1], // 10 + 40
      [80, 2], // 50 + 30
    ]);
  });

  it('distributes justifySlack evenly across (runs.length - 1) gaps', () => {
    // 3 runs → 2 gaps. 6px slack → 3px per gap.
    const l = line([run(40), run(30), run(50)], 6);
    expect(walk(l, 0)).toEqual([
      [0, 0],
      [43, 1], // 0 + 40 + 3
      [76, 2], // 43 + 30 + 3
    ]);
  });

  it('applies NO slack on a single-run line (no gap to distribute)', () => {
    const l = line([run(40)], 12);
    expect(walk(l, 5)).toEqual([[5, 0]]);
  });

  it('applies NO slack when justifySlack is 0 even with multiple runs', () => {
    const l = line([run(40), run(30)], 0);
    expect(walk(l, 0)).toEqual([
      [0, 0],
      [40, 1],
    ]);
  });

  it('does not append slack after the last run', () => {
    // The last run starts flush after the previous advance; no trailing gap.
    const l = line([run(20), run(20)], 10);
    const positions = walk(l, 0).map(([x]) => x);
    // Run 0 at 0, run 1 at 20 + 10(slack) = 30. No 4th position past run 1.
    expect(positions).toEqual([0, 30]);
  });

  it('no-ops on an empty line (zero runs)', () => {
    const l = line([], 8);
    expect(walk(l, 7)).toEqual([]);
  });

  it('ignores negative justifySlack (guarded by > 0)', () => {
    const l = line([run(10), run(10)], -4);
    expect(walk(l, 0)).toEqual([
      [0, 0],
      [10, 1],
    ]);
  });
});
