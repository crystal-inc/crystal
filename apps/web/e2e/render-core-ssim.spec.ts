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
      /** Diagnostics used by the mid-gesture geometry test (see the harness). */
      debugApplyCamera?: (sceneId: string, cam: { x: number; y: number; scale: number }) => Promise<boolean>;
      setCamera?: (cam: { x: number; y: number; scale: number }) => void;
      samplePx?: (x: number, y: number) => { r: number; g: number; b: number; a: number } | null;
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

/**
 * MID-GESTURE geometry gate (the "shrink/grow while zooming" bug class).
 *
 * The settled corpus above can NEVER catch a misprojection that only exists
 * mid-gesture: `debugApplyCamera` settles every step, and a settled frame
 * re-bakes at the final scale. This test drives a LIVE scale sweep frame-by-
 * frame with the raw `setCamera` (no settle, exactly like a user's pinch) and,
 * per frame, checks a known rect edge sits at `world × scale`: a pixel just
 * INSIDE the expected edge must be content, a pixel just OUTSIDE must be page
 * background. Stale-blitted tiles are FINE (the blit scales the old texture to
 * the correct geometry) — what must never happen is the edge landing away from
 * `world × scale` (a tile projected with the wrong factor, the instances-1k
 * "kurczenie/powiększanie" report of 2026-07-03).
 *
 * Failure budget: uncovered tiles mid-drain legitimately show background for a
 * frame or two (a MISS, not a misprojection), so the gate is a pass-RATE (≥85%)
 * plus a no-consecutive-run bound (a real misprojection tracks the wrong factor
 * for a whole scale band → a long consecutive failure run; transient coverage
 * gaps scatter).
 */
test.describe('render-core mid-gesture geometry', () => {
  test('live zoom sweep keeps a known edge at world × scale', async ({ page }) => {
    test.setTimeout(240_000);
    await openHarness(page);

    const result = await page.evaluate(async () => {
      const g = window.__SHADOW_SSIM__!;
      // mixed-1k at camera (0,0): grid rect0 spans world (0..100, 0..100) — a
      // solid LCG fill on the page background (30,30,30). Its RIGHT edge is the
      // probe target: expected at 100·scale CSS px.
      await g.debugApplyCamera!('mixed-1k', { x: 0, y: 0, scale: 1 });
      const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
      for (let i = 0; i < 10; i++) await nextFrame();

      const dpr = window.devicePixelRatio || 1;
      const WORLD_EDGE = 100;
      const EDGE_MARGIN_DEV = 5; // AA fringe + snap tolerance, device px
      const isBg = (p: { r: number; g: number; b: number } | null): boolean =>
        p != null && Math.abs(p.r - 30) + Math.abs(p.g - 30) + Math.abs(p.b - 30) <= 40;

      const steps: number[] = [];
      for (let s = 1.0; s > 0.35; s -= 0.03) steps.push(s);
      for (let s = 0.35; s <= 2.0; s += 0.045) steps.push(s);
      for (let s = 2.0; s >= 1.0; s -= 0.05) steps.push(s);

      let pass = 0;
      let worstRun = 0;
      let run = 0;
      const failures: Array<{ s: number; inside: string; outside: string }> = [];
      for (const s of steps) {
        g.setCamera!({ x: 0, y: 0, scale: s });
        await nextFrame();
        const edgeDev = WORLD_EDGE * s * dpr;
        const yDev = Math.round(50 * s * dpr); // mid-height of the rect row
        const inside = g.samplePx!(Math.round(edgeDev - EDGE_MARGIN_DEV), yDev);
        const outside = g.samplePx!(Math.round(edgeDev + EDGE_MARGIN_DEV), yDev);
        const ok = inside != null && !isBg(inside) && isBg(outside);
        if (ok) {
          pass++;
          run = 0;
        } else {
          run++;
          worstRun = Math.max(worstRun, run);
          if (failures.length < 8) {
            failures.push({
              s: +s.toFixed(3),
              inside: inside ? `${inside.r},${inside.g},${inside.b}` : 'null',
              outside: outside ? `${outside.r},${outside.g},${outside.b}` : 'null',
            });
          }
        }
      }
      return { total: steps.length, pass, worstRun, failures };
    });

    const rate = result.pass / result.total;
    expect(
      rate,
      `mid-gesture edge pass-rate ${(rate * 100).toFixed(1)}% (${result.pass}/${result.total}); ` +
        `first failures: ${JSON.stringify(result.failures)}`,
    ).toBeGreaterThanOrEqual(0.85);
    expect(
      result.worstRun,
      `edge misprojected for ${result.worstRun} CONSECUTIVE frames (a scale band tracked the ` +
        `wrong factor); first failures: ${JSON.stringify(result.failures)}`,
    ).toBeLessThanOrEqual(6);
  });
});

/**
 * SETTLED-vs-COLD self-consistency (audit follow-up, 2026-07-04). A settled
 * frame must be pixel-identical (≤2/channel rounding) to a COLD re-render of
 * the SAME scene at the SAME camera — any difference is retained/stale tile
 * state leaking into the settled frame: the exact regression bucket that
 * dominated Penpot's render-wasm rollout (stale tiles, content bleed after
 * page switch) and that a two-renderer parity sweep is structurally blind to
 * (both captures would carry the same leaked state).
 *
 * CONTROL (the probe must be falsifiable): before trusting a zero-diff result,
 * the same comparator is pointed at two DIFFERENT cameras of the same scene —
 * it must report a large difference, proving it doesn't trivially return 0.
 */
test.describe('render-core settled-vs-cold self-consistency', () => {
  test('a settled frame equals a cold re-render of the same viewport', async ({ page }) => {
    test.setTimeout(420_000);
    await openHarness(page);

    // SENSITIVITY CONTROL: the probe's pixel comparator must be falsifiable —
    // two different cameras of the same scene must produce visibly different
    // frames, or a zero-diff gate result proves nothing.
    const sensitivity = await page.evaluate(async () => {
      const g = window.__SHADOW_SSIM__!;
      await g.debugApplyCamera!('mixed-1k', { x: -40, y: -40, scale: 1 });
      const at1 = g.debugRegion!(100, 100, 40, 40) as { rcMeanRgb: { r: number; g: number; b: number } };
      await g.debugApplyCamera!('mixed-1k', { x: -400, y: -400, scale: 1 });
      const at2 = g.debugRegion!(100, 100, 40, 40) as { rcMeanRgb: { r: number; g: number; b: number } };
      return (
        Math.abs(at1.rcMeanRgb.r - at2.rcMeanRgb.r) +
        Math.abs(at1.rcMeanRgb.g - at2.rcMeanRgb.g) +
        Math.abs(at1.rcMeanRgb.b - at2.rcMeanRgb.b)
      );
    });
    expect(
      sensitivity,
      'sensitivity control: two different cameras must produce different pixels',
    ).toBeGreaterThan(10);

    // THE GATE: warm settled frame == cold re-render, per scene × camera.
    const cases: Array<[string, { x: number; y: number; scale: number }]> = [
      ['mixed-1k', { x: -40, y: -40, scale: 1 }],
      ['real-file', { x: -40, y: -40, scale: 1 }],
      ['effects-2k', { x: -40, y: -40, scale: 1 }],
    ];
    for (const [sceneId, cam] of cases) {
      const r = await page.evaluate(
        async ([id, c]) => window.__SHADOW_SSIM__!.selfConsistency!(id as string, c as { x: number; y: number; scale: number }),
        [sceneId, cam] as const,
      );
      expect('error' in r ? `probe error: ${r.error}` : 'ok', `${sceneId} probe ran`).toBe('ok');
      if ('error' in r) continue;
      expect(
        r.diffPx,
        `${sceneId}[${cam.x},${cam.y}@${cam.scale}] settled frame differs from a cold re-render ` +
          `by ${r.diffPx}px (max channel diff ${r.maxChannelDiff}, first at ${r.firstX},${r.firstY}) — ` +
          `retained/stale tile state leaked into the settled frame`,
      ).toBe(0);
    }
  });
});
