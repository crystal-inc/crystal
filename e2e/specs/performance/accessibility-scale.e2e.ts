import { browser, expect } from "@wdio/globals";

import {
  CHUNK_BUDGET_MS,
  SCALE_MATERIALIZATION_BUDGET_MS,
  countMirrorNodes,
  installLongTaskObserver,
  longestTaskMs,
  measureAccessibleNameLookupMs,
  measureMaterializationMs,
  measureReconcileMs,
  percentile,
  waitForCanvasReady,
} from "../../harness/performance/accessibility.ts";
import { createHarness } from "../../harness/index.ts";

// LIVE + HUMAN-GATED. The scale perf gates run only in the manual browser pass
// (`e2e:web`); this file has to typecheck under `pnpm --dir e2e check-types` and describes
// the intended measurement. It is NOT part of the autonomous suite.
//
// How a scale scene is opened: the deterministic 1k/10k/100k bench scenes ship
// behind the dev `/bench/:sceneId` route (mixed-1k / mixed-10k / flat-100k). The
// accessibility mirror is a persisted USER PREFERENCE, so opening any fixture
// once (which enables + persists the preference through the visible toggle) then
// navigating to the bench route mounts the mirror over the scale scene — no test
// action mutates the scene, and readiness is observed via `aria-busy`, never a
// fixed timeout.

const SCALE_SCENES = [
  { label: "1k" as const, sceneId: "mixed-1k" },
  { label: "10k" as const, sceneId: "mixed-10k" },
  { label: "100k" as const, sceneId: "flat-100k" },
];

async function enableMirrorPreference(): Promise<void> {
  // openFixture drives the visible "Adapt canvas for screen readers" toggle and
  // waits for the canvas root — persisting the preference for the bench route.
  const { app } = createHarness();
  await app.openFixture("single-rectangle");
}

async function openBenchScene(sceneId: string): Promise<void> {
  await browser.url(`/bench/${sceneId}`);
}

describe("accessibility scale", () => {
  for (const scene of SCALE_SCENES) {
    // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
    it(`materializes the ${scene.label} scene within budget in bounded chunks`, async () => {
      const { target, automationProfile } = createHarness();
      await enableMirrorPreference();
      await installLongTaskObserver();

      const materializationMs = await measureMaterializationMs(
        target,
        automationProfile,
        () => openBenchScene(scene.sceneId),
      );

      expect(materializationMs).toBeLessThanOrEqual(
        SCALE_MATERIALIZATION_BUDGET_MS[scene.label],
      );
      // Scheduling, not virtualization: the whole tree eventually materializes.
      expect(await countMirrorNodes()).toBeGreaterThan(0);
      // No single chunk blocks the main thread past one frame budget.
      expect(await longestTaskMs()).toBeLessThanOrEqual(CHUNK_BUDGET_MS);
    });
  }

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("resolves a node by accessible name after readiness on the 1k scene", async () => {
    const { target, automationProfile } = createHarness();
    await enableMirrorPreference();
    await openBenchScene("mixed-1k");
    await waitForCanvasReady(target, automationProfile);

    // A mixed-1k node carries a deterministic text label; the lookup is the same
    // accessible-name contract every editor spec uses.
    const lookupMs = await measureAccessibleNameLookupMs(
      target,
      automationProfile,
      "Lorem ipsum dolor 0-0",
    );
    expect(lookupMs).toBeLessThanOrEqual(SCALE_MATERIALIZATION_BUDGET_MS["1k"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("keeps single-node reconciles jank-free on the 10k scene", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await enableMirrorPreference();
    await openBenchScene("mixed-10k");
    await waitForCanvasReady(target, automationProfile);
    // Select a node so an arrow nudge is a single-node transform reconcile.
    await (await editor.node("Lorem ipsum dolor 0-0")).click();

    await installLongTaskObserver();
    const wallClockSamples: number[] = [];
    for (let i = 0; i < 20; i++) {
      // A keyboard nudge is a single-node transform update. It does NOT raise
      // `aria-busy` (that is the full-build signal), so the reconcile lands on
      // the incremental rAF path, not a rebuild.
      wallClockSamples.push(
        await measureReconcileMs(() => app.keyboard.press("ArrowRight")),
      );
    }

    // Truthful main-thread gate: no reconcile produced a long task beyond one
    // frame budget. (The `longtask` API only surfaces tasks over ~50ms, so this
    // catches jank spikes; the strict single-node reconcile p95 <= 8ms figure is
    // read from the DevTools performance panel during the manual pass.)
    expect(await longestTaskMs()).toBeLessThanOrEqual(CHUNK_BUDGET_MS);
    // Reported p95 of the input round-trip (driver latency included) — a
    // regression tripwire PRINTED for the manual review, not a hard budget (a
    // wall-clock ms is always >= 0, so asserting that would be vacuous).
    console.log(
      `[perf] 10k single-node reconcile p95 (wall-clock, driver latency included): ${percentile(wallClockSamples, 0.95)}ms`,
    );
  });
});
