/**
 * Pins the stroke-pipeline geometry + font lookups extracted into
 * `render/strokePlacement.ts`:
 *
 *   - collectStrokeRunPlacements: baseX walks via the shared
 *     `forEachRunPlacement` (justify-slack aware); baseY comes from
 *     `computeLineBaselineY` (the SAME baseline the fill path uses), NOT from
 *     `line.baseline` — so strokes land exactly under their painted fills
 *     (BUG C). With no BitmapFont in PIXI's Cache (test wiring), that helper
 *     falls back to `lineTop + blockSize * 0.8`; the exact font-metric branch
 *     is covered by baselineAlignment's own tests.
 *   - lookupGlyphPaths / lookupFontUpem: shared first-run store-key
 *     resolution, with lookupFontUpem's 2048 FALLBACK preserved across every
 *     guard miss (no store, no registration, empty layout).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mutable test wiring for the active SDF font store + harfbuzzjs registry.
const storeState: {
  store: {
    getPaths: (key: unknown) => ReadonlyMap<number, string> | null;
    getUpem: (key: unknown) => number | null;
  } | null;
} = { store: null };
const registryState: { registered: { hash: string } | null } = { registered: null };

vi.mock('../../../../src/shapes/text/sdf/activeFontStore', () => ({
  getActiveFontStore: () => storeState.store,
}));
vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getRegistered: () => registryState.registered,
}));

import {
  collectStrokeRunPlacements,
  lookupGlyphPaths,
  lookupFontUpem,
} from '../../../../src/shapes/text/render/strokePlacement';
import type { LayoutResult, LayoutRun, LayoutLine } from '../../../../src/shapes/text/types';

function run(inlineSize: number): LayoutRun {
  return { inlineSize, fontFamily: 'Inter', fontWeight: 400, fontStyle: 'normal' } as unknown as LayoutRun;
}

function line(partial: Partial<LayoutLine>): LayoutLine {
  return {
    runs: [],
    baseline: 0,
    blockStart: 0,
    inlineSize: 0,
    blockSize: 20,
    justifySlack: 0,
    listIndent: 0,
    paragraphIndent: 0,
    textAlign: 'left',
    direction: 'ltr',
    ...partial,
  } as unknown as LayoutLine;
}

function layout(lines: LayoutLine[]): LayoutResult {
  return { lines, writingMode: 'horizontal-tb', truncated: false, inlineSize: 0, blockSize: 0 };
}

beforeEach(() => {
  storeState.store = null;
  registryState.registered = null;
});

describe('collectStrokeRunPlacements', () => {
  it('baseY comes from computeLineBaselineY (blockSize*0.8 fallback), NOT line.baseline; baseX walks each run inlineSize', () => {
    // `baseline: 999` is a poison value — if the code still derived baseY from
    // `line.baseline` this would read 1099. baseY must instead be
    // blockStart(100) + blockSize(20)*0.8 = 116 (computeLineBaselineY's
    // no-font-cached fallback), proving the stroke shares the fill's baseline.
    const l = line({ runs: [run(40), run(30)], blockStart: 100, baseline: 999, blockSize: 20 });
    const out = collectStrokeRunPlacements(layout([l]), 200);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ baseX: 0, baseY: 116 });
    expect(out[1]).toMatchObject({ baseX: 40, baseY: 116 });
  });

  it('shares the justify-slack distribution with the fill path', () => {
    // 3 runs, 6px slack → 3px per gap (same math as forEachRunPlacement).
    const l = line({ runs: [run(40), run(30), run(50)], justifySlack: 6, baseline: 0, blockStart: 0 });
    const xs = collectStrokeRunPlacements(layout([l]), 400).map((p) => p.baseX);
    expect(xs).toEqual([0, 43, 76]);
  });

  it('flattens placements across multiple lines, each with its own baseY', () => {
    // baseline poison values again — baseY = blockStart + blockSize(20)*0.8.
    const l1 = line({ runs: [run(10)], blockStart: 0, baseline: 999, blockSize: 20 });
    const l2 = line({ runs: [run(20)], blockStart: 40, baseline: 999, blockSize: 20 });
    const out = collectStrokeRunPlacements(layout([l1, l2]), 200);
    expect(out.map((p) => p.baseY)).toEqual([16, 56]);
  });
});

describe('lookupFontUpem', () => {
  it('returns store.getUpem when store + registration resolve', () => {
    registryState.registered = { hash: 'h' };
    storeState.store = { getPaths: () => null, getUpem: () => 1000 };
    expect(lookupFontUpem(layout([line({ runs: [run(10)] })]))).toBe(1000);
  });

  it('falls back to 2048 when store.getUpem returns null', () => {
    registryState.registered = { hash: 'h' };
    storeState.store = { getPaths: () => null, getUpem: () => null };
    expect(lookupFontUpem(layout([line({ runs: [run(10)] })]))).toBe(2048);
  });

  it('falls back to 2048 when no font store is active', () => {
    registryState.registered = { hash: 'h' };
    storeState.store = null;
    expect(lookupFontUpem(layout([line({ runs: [run(10)] })]))).toBe(2048);
  });

  it('falls back to 2048 when the first run font is not registered', () => {
    registryState.registered = null;
    storeState.store = { getPaths: () => null, getUpem: () => 1000 };
    expect(lookupFontUpem(layout([line({ runs: [run(10)] })]))).toBe(2048);
  });

  it('falls back to 2048 for an empty layout', () => {
    registryState.registered = { hash: 'h' };
    storeState.store = { getPaths: () => null, getUpem: () => 1000 };
    expect(lookupFontUpem(layout([]))).toBe(2048);
  });
});

describe('lookupGlyphPaths', () => {
  it('returns store.getPaths when store + registration resolve', () => {
    const paths = new Map<number, string>([[72, 'M0 0']]);
    registryState.registered = { hash: 'h' };
    storeState.store = { getPaths: () => paths, getUpem: () => null };
    expect(lookupGlyphPaths(layout([line({ runs: [run(10)] })]))).toBe(paths);
  });

  it('returns null when no font store is active', () => {
    registryState.registered = { hash: 'h' };
    storeState.store = null;
    expect(lookupGlyphPaths(layout([line({ runs: [run(10)] })]))).toBeNull();
  });

  it('returns null when the first run font is not registered', () => {
    registryState.registered = null;
    storeState.store = { getPaths: () => new Map(), getUpem: () => null };
    expect(lookupGlyphPaths(layout([line({ runs: [run(10)] })]))).toBeNull();
  });

  it('returns null for an empty layout (no runs)', () => {
    registryState.registered = { hash: 'h' };
    storeState.store = { getPaths: () => new Map(), getUpem: () => null };
    expect(lookupGlyphPaths(layout([]))).toBeNull();
  });
});
