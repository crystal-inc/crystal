/**
 * Perf gate for the text-rendering pipeline.
 *
 * Benchmarks `layoutTextDoc` — the pure-compute layout pass that turns a
 * `Y.XmlFragment` into a laid-out tree of lines + runs. This is the hottest
 * synchronous path in the rendering pipeline and the only piece we can
 * realistically benchmark under vitest's node env (the SDF atlas mesh-build
 * downstream needs a WASM runtime that isn't worth wiring up just for a
 * synthetic micro-bench).
 *
 * Method:
 *   - 5 warm-up iterations (JIT settles)
 *   - 100 measured iterations (`performance.now()` deltas)
 *   - sort, report p50 + p95
 *
 * Threshold enforcement is gated behind `PERF_GATE=1` — absolute millisecond
 * targets are too flaky to enforce on every CI runner (shared VMs, noisy
 * neighbours, ARM vs x64). Without the flag the test logs the percentiles
 * so they show up in CI output (and regressions can be spotted by humans
 * reviewing the log), but never fails. Enable the flag for the dedicated
 * benchmark job on a calibrated runner.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as Y from 'yjs';

import { layoutTextDoc } from '../../../../src/shapes/text/layout';
import type { LayoutOptions, LayoutRun } from '../../../../src/shapes/text/types';
import { buildFragmentFromJson } from '../../../fixtures/layout-snapshots/_index';
import {
  buildStrokeGraphics,
  type RunPlacement as StrokeRunPlacement,
} from '../../../../src/shapes/text/msdf/buildStrokeGraphics';

const ITERATIONS = 100;
const WARMUP = 5;
const TARGET_P50_MS = 4;
const TARGET_P95_MS = 8;

// Set `PERF_GATE=1` (or any truthy value) to enforce the millisecond
// thresholds — meant for the dedicated benchmark job on a calibrated runner,
// NOT for the default `pnpm test` run on shared CI infra where noise routinely
// blows past 8ms p95.
const ENFORCE_THRESHOLDS = Boolean(process.env.PERF_GATE);

/**
 * Exactly 1000 characters of lorem-ipsum-style filler. Built by repeating a
 * base passage until we exceed 1000 chars, then slicing — deterministic
 * regardless of upstream edits.
 */
const LOREM_BASE =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. ' +
  'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ' +
  'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ' +
  'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. ' +
  'Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. ' +
  'Curabitur pretium tincidunt lacus nulla gravida orci a odio nullam varius turpis et commodo pharetra. ' +
  'Integer aliquam adipiscing libero etiam ultricies nisi vel augue curabitur ullamcorper sapien tincidunt. ';
const LOREM_1000 = LOREM_BASE.repeat(Math.ceil(1000 / LOREM_BASE.length)).slice(0, 1000);

const FRAGMENT_JSON = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
      content: [{ type: 'text', marks: [], text: LOREM_1000 }],
    },
  ],
};

const OPTIONS: LayoutOptions = {
  boxWidth: 400,
  boxHeight: 600,
  autoResize: 'fixed',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
};

describe('Text rendering perf gate', () => {
  let fragment: Y.XmlFragment;

  beforeAll(() => {
    fragment = buildFragmentFromJson(FRAGMENT_JSON);
    // Sanity check: confirm the input is the 1000-char doc we expect.
    expect(LOREM_1000).toHaveLength(1000);
  });

  const titleSuffix = ENFORCE_THRESHOLDS
    ? `p50 < ${TARGET_P50_MS}ms, p95 < ${TARGET_P95_MS}ms`
    : 'report-only (set PERF_GATE=1 to enforce)';
  it(`layoutTextDoc 1000-char doc: ${titleSuffix}`, () => {
    // Warm-up — let any JIT/inline-cache settle before measuring.
    for (let i = 0; i < WARMUP; i++) {
      layoutTextDoc(fragment, OPTIONS);
    }

    const samples: number[] = [];
    for (let i = 0; i < ITERATIONS; i++) {
      const start = performance.now();
      layoutTextDoc(fragment, OPTIONS);
      samples.push(performance.now() - start);
    }

    samples.sort((a, b) => a - b);
    const p50 = samples[Math.floor(samples.length * 0.5)]!;
    const p95 = samples[Math.floor(samples.length * 0.95)]!;
    const min = samples[0]!;
    const max = samples[samples.length - 1]!;

    console.log(
      `[perf] layoutTextDoc 1000-char (n=${ITERATIONS}): ` +
        `p50=${p50.toFixed(3)}ms p95=${p95.toFixed(3)}ms ` +
        `min=${min.toFixed(3)}ms max=${max.toFixed(3)}ms`,
    );

    if (ENFORCE_THRESHOLDS) {
      expect(p50).toBeLessThan(TARGET_P50_MS);
      expect(p95).toBeLessThan(TARGET_P95_MS);
    }
  });
});

/**
 * Stroke tessellation is a ONE-SHOT per-edit cost — buildStrokeGraphics runs
 * once per stroke LAYER per text node when the content / stroke config / font
 * changes. After tessellation, the resulting `Graphics` mesh is static and
 * subsequent frames cost zero CPU.
 *
 * Spec criterion 7: ≤5ms per typical text run (10-50 glyphs) on a calibrated
 * machine. As with the layout gate above, the absolute ms thresholds are
 * report-only by default and only enforced when `PERF_GATE=1` — shared CI is
 * too noisy to gate on raw wall-clock.
 *
 * Budgets used here:
 *   1. Single 50-glyph run, 1 stroke         → <5ms  (spec criterion 7)
 *   2. 100 nodes × 1 stroke                  → <500ms (5ms × 100 upper bound)
 *   3. 100 nodes × 3 stacked strokes         → <1500ms (linear scaling × 3)
 */
// Sample SVG path approximating a small glyph (rectangle outline with an
// interior hole — letter 'A'-shape). Detailed enough to exercise the
// tessellator without being unrealistic: two subpaths, distinct vertices,
// a hole.
const SAMPLE_GLYPH_PATH =
  'M 100 0 L 500 0 L 600 800 L 0 800 Z M 200 100 L 400 100 L 350 600 L 250 600 Z';

function makeStrokeRun(text: string, fontSize = 16): LayoutRun {
  const advances: number[] = [];
  let acc = 0;
  for (let i = 0; i < text.length; i++) {
    acc += 10;
    advances.push(acc);
  }
  return {
    text,
    fontSize,
    fontFamily: 'Inter',
    fontWeight: 400,
    fontStyle: 'normal',
    color: '#000',
    letterSpacing: 0,
    textDecoration: 'none',
    textCase: 'none',
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
    pmStart: 0,
    pmEnd: text.length,
    inlineSize: acc,
    blockSize: 20,
    glyphAdvances: advances,
    graphemeToCodeUnit: text.split('').map((_, i) => i),
    sourceText: text,
    graphemeToSourceCodeUnit: text.split('').map((_, i) => i),
    direction: 'ltr',
  };
}

// codepoint → path map covering printable ASCII + space. Same path for every
// char (the tessellator doesn't care which glyph shape it gets; we only need
// realistic vertex counts).
const codepointToPath: ReadonlyMap<number, string> = new Map(
  Array.from({ length: 95 }, (_, i) => [i + 32, SAMPLE_GLYPH_PATH] as const),
);

const STROKE_SINGLE_RUN_MS = 5;
const STROKE_100_NODES_MS = 500;
const STROKE_100_NODES_3X_MS = 1500;

describe('Stroke tessellation perf gate', () => {
  const titleSuffix = ENFORCE_THRESHOLDS
    ? 'enforced'
    : 'report-only (set PERF_GATE=1 to enforce)';

  it(`single 50-glyph run, 1 stroke layer < ${STROKE_SINGLE_RUN_MS}ms — ${titleSuffix}`, () => {
    const placements: readonly StrokeRunPlacement[] = [
      { run: makeStrokeRun('The quick brown fox jumps over the lazy dog AB'), baseX: 0, baseY: 0 },
    ];
    // Warm-up so the first JIT/inline-cache miss doesn't dominate the measurement.
    for (let i = 0; i < 3; i++) {
      buildStrokeGraphics({
        runs: placements,
        codepointToPath,
        stroke: { tint: 0, alpha: 1, width: 2, position: 'center' },
        upem: 1000,
        advanceForCodepoint: () => 30,
        advanceFontSize: 64,
      });
    }
    const start = performance.now();
    buildStrokeGraphics({
      runs: placements,
      codepointToPath,
      stroke: { tint: 0, alpha: 1, width: 2, position: 'center' },
      upem: 1000,
      advanceForCodepoint: () => 30,
      advanceFontSize: 64,
    });
    const elapsed = performance.now() - start;
    console.log(
      `[perf] buildStrokeGraphics 50-glyph × 1 stroke: ${elapsed.toFixed(3)}ms`,
    );
    if (ENFORCE_THRESHOLDS) {
      expect(elapsed).toBeLessThan(STROKE_SINGLE_RUN_MS);
    }
  });

  it(`100 nodes × 1 stroke layer < ${STROKE_100_NODES_MS}ms — ${titleSuffix}`, () => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      buildStrokeGraphics({
        runs: [{ run: makeStrokeRun(`Node ${i}`), baseX: 0, baseY: 0 }],
        codepointToPath,
        stroke: { tint: 0, alpha: 1, width: 2, position: 'center' },
        upem: 1000,
        advanceForCodepoint: () => 30,
        advanceFontSize: 64,
      });
    }
    const elapsed = performance.now() - start;
    console.log(
      `[perf] buildStrokeGraphics 100 nodes × 1 stroke: ${elapsed.toFixed(3)}ms`,
    );
    if (ENFORCE_THRESHOLDS) {
      expect(elapsed).toBeLessThan(STROKE_100_NODES_MS);
    }
  });

  it(`100 nodes × 3 stacked strokes < ${STROKE_100_NODES_3X_MS}ms — ${titleSuffix}`, () => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      const placements: readonly StrokeRunPlacement[] = [
        { run: makeStrokeRun(`Node ${i}`), baseX: 0, baseY: 0 },
      ];
      buildStrokeGraphics({
        runs: placements,
        codepointToPath,
        stroke: { tint: 0xff0000, alpha: 1, width: 1, position: 'center' },
        upem: 1000,
        advanceForCodepoint: () => 30,
        advanceFontSize: 64,
      });
      buildStrokeGraphics({
        runs: placements,
        codepointToPath,
        stroke: { tint: 0x00ff00, alpha: 1, width: 3, position: 'center' },
        upem: 1000,
        advanceForCodepoint: () => 30,
        advanceFontSize: 64,
      });
      buildStrokeGraphics({
        runs: placements,
        codepointToPath,
        stroke: { tint: 0x0000ff, alpha: 1, width: 5, position: 'center' },
        upem: 1000,
        advanceForCodepoint: () => 30,
        advanceFontSize: 64,
      });
    }
    const elapsed = performance.now() - start;
    console.log(
      `[perf] buildStrokeGraphics 100 nodes × 3 strokes: ${elapsed.toFixed(3)}ms`,
    );
    if (ENFORCE_THRESHOLDS) {
      expect(elapsed).toBeLessThan(STROKE_100_NODES_3X_MS);
    }
  });
});
