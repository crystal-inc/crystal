/**
 * Perf gate for the text-rendering pipeline.
 *
 * Benchmarks `layoutTextDoc` — the pure-compute layout pass that turns a
 * `Y.XmlFragment` into a laid-out tree of lines + runs. This is the hottest
 * synchronous path in the rendering pipeline and the only piece we can
 * realistically benchmark under vitest's node env (the Skia/atlas mesh-build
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
import type { LayoutOptions } from '../../../../src/shapes/text/types';
import { buildFragmentFromJson } from '../../../fixtures/layout-snapshots/_index';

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
