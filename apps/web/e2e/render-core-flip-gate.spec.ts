/**
 * Headless Playwright flip-gate spec (review finding B#2).
 *
 * Turns the `/spike-flip-gate` harness (caret latency / frame-pacing / IME) from
 * a dev-only, hand-measured number into a COMMITTED, automated CI gate. It
 * navigates to the harness, runs all three measured axes via
 * `window.__FLIP_GATE__.runGate()`, reads the assembled scorecard, and ASSERTS:
 *
 *   - Axis 2 — caret input→paint p95 < 20ms AND first-frame correct.
 *   - Axis 4 — frame-pacing ≥95% on-time, idle === 0, plus the B#7 Partial-ratio
 *     ceiling + worst-Partial-frame delta gate.
 *   - Axis 3 — IME composition→doc→repaint PIPELINE passes for every path. Glyph
 *     correctness is deliberately NOT asserted (the 9R-5P relabel / B#6: a
 *     headless harness draws tofu for an unbundled script and still re-rasters a
 *     tile, so a pipeline-PASS must never be read as glyph-verified).
 *
 * A regression on any asserted axis FAILS the run. The live numbers are logged so
 * the CI output is the flip-readiness record.
 */
import { test, expect, type Page } from '@playwright/test';

interface LatencyStats {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  mean: number;
}

interface FlipGateScorecard {
  caret: {
    pass: boolean;
    firstFrameCorrect: boolean;
    stats: LatencyStats;
    gateMs: number;
  };
  gesture: { stats: LatencyStats };
  pacing: {
    pass: boolean;
    stats: {
      totalFrames: number;
      partialFrames: number;
      partialRatio: number;
      pacedFrames: number;
      onTimeRatio: number;
      maxPartialDeltaMs: number;
      maxInstanceRebakes: number;
    };
    loaf: { count: number; maxDurationMs: number; totalBlockingMs: number };
    idleFrames: number;
    passRatioGate: number;
    partialRatioCeiling: number;
    partialMaxDeltaGateMs: number;
  };
  ime: {
    pass: boolean;
    glyphCorrectnessAsserted: boolean;
    paths: Array<{
      path: string;
      pass: boolean;
      committed: string;
      expected: string;
    }>;
  };
  pass: boolean;
}

declare global {
  interface Window {
    __FLIP_GATE__?: {
      ready: boolean;
      runGate?: () => Promise<FlipGateScorecard>;
      scorecard: FlipGateScorecard | null;
    };
  }
}

/** Reach the flip-gate harness, confirm render-core loaded + the global is armed. */
async function openHarness(page: Page): Promise<void> {
  const renderCoreLoaded = page.waitForResponse(
    (r) => /render_core\.js(\?|$)/.test(r.url()),
    { timeout: 60_000 },
  );

  await page.goto('/spike-flip-gate');
  await renderCoreLoaded;

  await page.waitForFunction(
    () =>
      window.__FLIP_GATE__?.ready === true && !!window.__FLIP_GATE__.runGate,
    null,
    { timeout: 120_000 },
  );
}

test.describe('render-core flip gate', () => {
  // runGate drives 40 caret edits + 120 pacing frames + IME + a 600ms idle
  // window — generous but BOUNDED. The default per-test timeout (90s) covers it.
  test('caret / pacing / IME axes pass', async ({ page }) => {
    await openHarness(page);

    const card = await page.evaluate(
      () => window.__FLIP_GATE__!.runGate!(),
      undefined,
    );

    // LIVE flip-readiness numbers — the committed record.
    console.log('\n=== render-core flip gate (LIVE) ===');
    console.log(
      `  caret: p50=${card.caret.stats.p50.toFixed(2)} p95=${card.caret.stats.p95.toFixed(2)} ` +
        `p99=${card.caret.stats.p99.toFixed(2)}ms (gate <${card.caret.gateMs}ms); ` +
        `first-frame ${card.caret.firstFrameCorrect ? 'OK' : 'WRONG'} → ${card.caret.pass ? 'PASS' : 'FAIL'}`,
    );
    console.log(
      `  pacing: ${(card.pacing.stats.onTimeRatio * 100).toFixed(1)}% <16.7ms ` +
        `(gate ${(card.pacing.passRatioGate * 100).toFixed(0)}%); ` +
        `partial=${(card.pacing.stats.partialRatio * 100).toFixed(1)}% ` +
        `(ceiling ${(card.pacing.partialRatioCeiling * 100).toFixed(0)}%); ` +
        `maxPartialΔ=${card.pacing.stats.maxPartialDeltaMs.toFixed(1)}ms ` +
        `(gate <${card.pacing.partialMaxDeltaGateMs}ms); idle=${card.pacing.idleFrames}; ` +
        `LoAF=${card.pacing.loaf.count} → ${card.pacing.pass ? 'PASS' : 'FAIL'}`,
    );
    console.log(
      `  ime (PIPELINE only; glyph-correctness NOT asserted): ` +
        card.ime.paths
          .map(
            (p) => `${p.path}:${p.pass ? 'OK' : 'FAIL'}(${p.committed || '∅'})`,
          )
          .join('  ') +
        ` → ${card.ime.pass ? 'PASS' : 'FAIL'}`,
    );

    // AXIS 2 — caret latency. p95 < 20ms AND first-frame correct.
    expect(
      card.caret.stats.count,
      'caret latency samples recorded',
    ).toBeGreaterThan(0);
    expect(card.caret.stats.p95, 'caret p95 < 20ms').toBeLessThan(20);
    expect(card.caret.firstFrameCorrect, 'caret first-frame correct').toBe(
      true,
    );
    expect(card.caret.pass).toBe(true);

    // AXIS 4 — frame-pacing. ≥95% on-time, idle 0, plus the B#7 ceilings.
    expect(
      card.pacing.stats.pacedFrames,
      'paced frames recorded',
    ).toBeGreaterThan(0);
    expect(
      card.pacing.stats.onTimeRatio,
      'pacing ≥95% on-time',
    ).toBeGreaterThanOrEqual(0.95);
    expect(card.pacing.idleFrames, 'idle window produced 0 frames').toBe(0);
    expect(
      card.pacing.stats.partialRatio,
      'Partial ratio under ceiling',
    ).toBeLessThanOrEqual(card.pacing.partialRatioCeiling);
    expect(
      card.pacing.stats.maxPartialDeltaMs,
      'no perceptibly-long Partial frame',
    ).toBeLessThan(card.pacing.partialMaxDeltaGateMs);
    // TIGHTENING (pacing diagnosis 2026-07-03): even the WORST paced frames must
    // stay inside the same vsync train — p99 under the 1.5×period dropped-frame
    // boundary. Measured headroom: edits p99=20.6ms vs the 25ms boundary.
    expect(
      card.pacing.stats.deltaStats.p99,
      'p99 inter-frame delta inside the vsync train (<1.5×period)',
    ).toBeLessThan(16.7 * 1.5);
    // THE DIRECT BUDGET GATE (pacing diagnosis 2026-07-03): measured per-frame
    // engine WORK (TS stages + wasm render) must fit the 60fps budget — this is
    // the "no frame's work may exceed 16.7ms" intent, gated on the work itself
    // rather than on scheduler-jittered callback timestamps. Measured headroom
    // today: edit-frame work is ~2–4ms.
    expect(
      card.pacing.stats.workStats.count,
      'work samples recorded',
    ).toBeGreaterThan(0);
    expect(
      card.pacing.stats.workStats.p95,
      'p95 per-frame engine work < 16.7ms frame budget',
    ).toBeLessThan(16.7);
    expect(card.pacing.pass).toBe(true);

    // AXIS 3 — IME PIPELINE pass for every path (glyph-correctness NOT asserted,
    // honoring the 9R-5P relabel: a headless run re-rasters a tile even for tofu).
    expect(card.ime.paths.length, 'IME paths exercised').toBeGreaterThan(0);
    for (const p of card.ime.paths) {
      expect(p.committed, `IME ${p.path} committed === expected`).toBe(
        p.expected,
      );
      expect(p.pass, `IME ${p.path} pipeline pass`).toBe(true);
    }
    expect(card.ime.pass).toBe(true);

    // Top-level gate.
    expect(card.pass, 'all measured flip-gate axes pass').toBe(true);
  });
});
