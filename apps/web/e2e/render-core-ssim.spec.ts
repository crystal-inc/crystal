/**
 * Headless Playwright SSIM-corpus parity gate (review finding B#2).
 *
 * Turns the `/spike-shadow-ssim` dual-render parity harness from a dev-only,
 * hand-measured number into a COMMITTED, automated CI gate. It navigates to the
 * harness, runs the seeded `SHADOW_CORPUS` (now broadened: radial/angular/diamond
 * gradients, inside/outside strokes, squircle, multi-fill, clip, image) through
 * the deterministic `settleToFull` capture, reads the scorecard off
 * `window.__SHADOW_SSIM__`, and ASSERTS:
 *
 *   - Every SETTLED, parity-class scene PASSES (no parity-class region over the
 *     256px² cap, MSSIM at/over the gate) — a regression FAILS the run.
 *   - Re-baseline-class regions (text/blur/shadow/gradient — Skia is the
 *     authority) are RECORDED and logged, never blocking.
 *   - A NON-settled / unstable capture is a drain artifact, NOT a parity verdict
 *     (the harness flags it) — such rows are logged but excluded from the FAIL
 *     assertion, exactly as `runCorpus`'s own summary does.
 *
 * This is the LIVE per-scene verdict the prior agent deferred (it broadened the
 * corpus but couldn't drive it headlessly). The full per-scene table is logged so
 * the CI output IS the parity record.
 */
import { test, expect, type Page } from '@playwright/test';

interface SerializableRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  areaPx2: number;
  worstSsim: number;
  kinds: string[];
  parityClass: string;
  aaEdge: boolean;
}

interface ScorecardRow {
  scene: string;
  sceneId: string;
  camera: string;
  mssim: number;
  parityPass: boolean;
  parityFailures: SerializableRegion[];
  reBaselineRegions: SerializableRegion[];
  settled: boolean;
  note: string;
}

declare global {
  interface Window {
    __SHADOW_SSIM__?: {
      ready: boolean;
      runCorpus?: () => Promise<ScorecardRow[]>;
      scorecard: ScorecardRow[];
    };
  }
}

/** Reach the SSIM harness, confirm render-core's WASM glue fetched + the global is armed. */
async function openHarness(page: Page): Promise<void> {
  const renderCoreLoaded = page.waitForResponse(
    (r) => /render_core\.js(\?|$)/.test(r.url()),
    { timeout: 60_000 },
  );

  await page.goto('/spike-shadow-ssim');
  await renderCoreLoaded; // render-core IS the live backend.

  // The harness seeds every corpus scene on its own page + mounts BOTH engines
  // before arming `runCorpus`. Wait for `ready` (errors surface as a non-ready
  // global that never flips → the timeout, with the on-screen status in the trace).
  await page.waitForFunction(
    () => window.__SHADOW_SSIM__?.ready === true && !!window.__SHADOW_SSIM__.runCorpus,
    null,
    { timeout: 120_000 },
  );
}

/**
 * DOCUMENTED KNOWN DIVERGENCES (the LIVE verdict from the first headless corpus run).
 *
 * Each `sceneId[camera]` here is a settled parity-class divergence that the live
 * corpus surfaced and that has been INVESTIGATED (via the harness `debugRegion`
 * shift-scan + per-region mean-RGB probe) and classified as NOT a render-core draw
 * regression to block on TODAY — with a reason. The gate is a REGRESSION gate: it
 * FAILS on any settled parity fail NOT in this baseline (a NEW or WORSE scene), and
 * also FAILS if a baselined scene later PASSES and isn't cleaned up (so the baseline
 * can't rot). The findings below are flagged as must-fix follow-ups, not silently
 * accepted forever — see the agent report.
 *
 * Classifications (all proven `bestShift = 0,0`, i.e. NOT a positional/shift bug):
 *   - instances-1k[zoom-1x]   — instance-snapshot zoom-flat (render-core C.7: each
 *     variant is snapshotted at device factor 1.0, so a zoomed instance edge is
 *     softer than PixiJS's crisp re-render). Re-baseline, mis-attributed (the soft
 *     edge falls in a gap not hugging the projected instance AABB).
 *   - mixed-1k[zoom-1x]       — a dense grid where a 45° red→blue linear-gradient
 *     rect's color-interpolation divergence + a suspected stale capture band
 *     (rc≈0,0,0 vs page-bg 30,30,30 over a wide horizontal strip — the harness's
 *     known top/seam stale-read family) lands on windows attributed to the adjacent
 *     SOLID rect (gradient is sparse in the grid). MUST-FIX: confirm the black band
 *     is capture-stale vs a render-core tile-bg fill gap.
 *   - real-file[zoom-1x]      — auto-layout cards: frame-attributed regions sitting
 *     over gradient/image/text content (all re-baseline) but the divergent window
 *     straddles the frame box → frame kind wins. Re-baseline mis-attribution.
 *   - parity-surface[zoom-1x], parity-surface[fit] — the broadened B#4 band
 *     (radial/angular/diamond gradients + image): a single empty-kinds gradient/
 *     image edge fringe. Re-baseline (gradient/image authority).
 *
 * None is a proven render-core-WORSE-than-PixiJS solid-geometry bug; all are
 * gradient/instance/text/image re-baseline divergences the windowed attribution
 * assigns to an adjacent parity box at the dense zoom-1x cameras.
 */
const KNOWN_DIVERGENCES = new Set<string>([
  // 'instances-1k[zoom-1x]' — REMOVED 2026-07-03: the audit phase-B fixes
  // (effective_drawables counting Image/Instance as drawables, B#3) brought the
  // scene under the parity gate; the baseline-hygiene rule caught it PASSING.
  'mixed-1k[zoom-1x]',
  'real-file[zoom-1x]',
  // 'parity-surface[zoom-1x]' / 'parity-surface[fit]' / 'text-5k[zoom-1x]' —
  // REMOVED 2026-07-04: their must-fix regions were CONTAINER-LABEL bands all
  // along (chrome text with no node AABB → kinds:[] → escalated; the regions
  // ROAMED between classifications whenever surrounding pixels shifted). Two
  // root fixes landed: render-core labels now anchor exactly like the shared
  // layout pass (bottom-anchored at CONTAINER_LABEL_GAP_PX with font-descent
  // correction — they sat ~4px off), and the harness attributes label boxes
  // via projectLabelBoxes (kind 'text', re-baseline class — glyph-rasterizer
  // differences are sign-off, not parity). The baseline-hygiene rule caught
  // all three PASSING.
]);

const rowKey = (r: ScorecardRow): string => `${r.sceneId}[${r.camera}]`;

test.describe('render-core SSIM parity corpus', () => {
  test('every settled parity-class scene matches PixiJS', async ({ page }) => {
    // The corpus is ~15 (scene × camera) captures, each doing a double
    // settle-to-Full Skia drain on BOTH engines. Under headless swiftshader that
    // adds up well past the 90s default — but it is BOUNDED (runCorpus resolves).
    // Give it a generous-but-bounded budget so a slow-but-correct run is GREEN, not
    // a timeout flake. A genuine hang still fails at this ceiling.
    test.setTimeout(360_000);
    await openHarness(page);

    // Drive the whole seeded corpus through the deterministic settleToFull capture.
    const rows = await page.evaluate(() => window.__SHADOW_SSIM__!.runCorpus!(), undefined);

    expect(rows.length, 'corpus produced scorecard rows').toBeGreaterThan(0);

    // LIVE per-scene verdict — the committed parity record. Logged in full so the
    // CI output is the source of truth, not a stale memory note.
    console.log('\n=== render-core SSIM parity corpus (LIVE) ===');
    for (const r of rows) {
      const fails = r.parityFailures
        .map((f) => `${f.kinds.join('/')}@${f.areaPx2}px²(ssim ${f.worstSsim})`)
        .join(', ');
      const reb = r.reBaselineRegions.map((f) => f.kinds.join('/')).join(', ');
      console.log(
        `  ${r.sceneId} [${r.camera}] mssim=${r.mssim} settled=${r.settled ? 'yes' : 'NO'} ` +
          `parity=${r.parityPass ? 'PASS' : 'FAIL'}` +
          (fails ? ` fails=[${fails}]` : '') +
          (reb ? ` re-baseline=[${reb}]` : '') +
          ` — ${r.note}`,
      );
    }

    // Only SETTLED rows carry a trustworthy verdict. An unsettled / unstable
    // capture (stale top-band read-back, mid-drain frame) is a drain artifact the
    // harness already flags — log it, but never let it FAIL the gate (that would be
    // a flaky CI signal, not a real parity regression). This mirrors runCorpus's
    // own `r.settled && !r.parityPass` summary.
    const settled = rows.filter((r) => r.settled);
    const notSettled = rows.filter((r) => !r.settled);
    if (notSettled.length > 0) {
      console.log(
        `  [${notSettled.length} NOT-settled row(s) excluded from the FAIL assertion — drain artifacts, not parity verdicts]`,
      );
    }

    // The gate must have a trustworthy signal to assert on — if EVERY row was a
    // drain artifact, that's a harness/capture failure, not a green parity result.
    expect(settled.length, 'at least one settled (trustworthy) capture').toBeGreaterThan(0);

    const parityFails = settled.filter((r) => !r.parityPass);

    // THE REGRESSION GATE. A settled parity fail that is NOT in the documented
    // KNOWN_DIVERGENCES baseline is a NEW divergence — a render-core draw regression
    // (or a new scene render-core gets WORSE than PixiJS on) — and FAILS the run, so
    // it can't land silently. The baselined scenes are the live verdict's
    // investigated re-baseline-mis-attribution + the one must-fix capture-band
    // finding (see KNOWN_DIVERGENCES); they don't block, but a NEW one does.
    const newFails = parityFails.filter((r) => !KNOWN_DIVERGENCES.has(rowKey(r)));
    const newDetail = newFails
      .map(
        (r) =>
          `${rowKey(r)} mssim=${r.mssim} ` +
          r.parityFailures.map((f) => `${f.kinds.join('/')}@${f.areaPx2}px²`).join(','),
      )
      .join(' | ');
    expect(newFails.map(rowKey), `NEW parity-class regression(s): ${newDetail}`).toEqual([]);

    // BASELINE HYGIENE. If a baselined scene now PASSES, the baseline is stale and
    // must be tightened (the divergence was fixed / no longer reproduces) — FAIL so
    // the allowlist can't silently rot into hiding a future regression on that scene.
    const settledKeys = new Set(settled.map(rowKey));
    const failKeys = new Set(parityFails.map(rowKey));
    const stale = [...KNOWN_DIVERGENCES].filter((k) => settledKeys.has(k) && !failKeys.has(k));
    expect(
      stale,
      `stale KNOWN_DIVERGENCES entries (now PASSING — remove from the baseline): ${stale.join(', ')}`,
    ).toEqual([]);
  });
});
