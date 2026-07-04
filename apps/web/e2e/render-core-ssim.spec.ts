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
 * The baseline is EMPTY: every scene × camera passes the parity gate. History of
 * entries removed as their roots were fixed (each caught by the hygiene rule):
 *   - instances-1k[zoom-1x] — REMOVED 2026-07-03: audit phase-B fixes
 *     (effective_drawables counting Image/Instance as drawables, B#3).
 *   - parity-surface[zoom-1x] / parity-surface[fit] / text-5k[zoom-1x] — REMOVED
 *     2026-07-04: the must-fix regions were CONTAINER-LABEL bands (chrome text with
 *     no node AABB → kinds:[] → escalated, roaming between classifications). Root
 *     fixes: render-core labels bottom-anchor exactly like the shared layout pass
 *     (CONTAINER_LABEL_GAP_PX + font-descent correction), and the harness
 *     attributes label boxes via projectLabelBoxes (kind 'text', re-baseline).
 *   - mixed-1k[zoom-1x] — REMOVED 2026-07-04: the divergence was a PRODUCTION
 *     PixiJS bug, not render-core (render-core was CORRECT): NodeSyncRenderer's
 *     bulk syncTree parented a SECTION's children under the section's PARENT
 *     container (sections expose no childContainer), rendering their LOCAL coords
 *     as WORLD coords — the mixed-1k showcase-section child painted at (120,40)
 *     instead of (680,3580). Fixed in NodeSyncRenderer (fallback to the section
 *     shape's OWN container, matching `expectedParentContainer`) + pinned by a
 *     unit test. mssim went 0.9973 → 1.0 (pixel-parity).
 *   - real-file[zoom-1x] — REMOVED 2026-07-04: six frame-attributed regions were
 *     TEXT-OVERFLOW glyphs (fixed 40px-high title box, three laid-out lines,
 *     truncation 'none' → glyphs paint past the transform box; both engines paint
 *     them, rasterizers differ by ~2px — re-baseline class). The projected text
 *     box now covers the painted extent (projectNodeBoxes textExtent option, fed
 *     from the live PixiJS layout), so overflow diffs attribute to the text node
 *     instead of the surrounding frame.
 */
const KNOWN_DIVERGENCES = new Set<string>([]);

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
