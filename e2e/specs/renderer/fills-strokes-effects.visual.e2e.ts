import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Renderer-canonical VISUAL suite — captures the `renderer-canonical-effects`
// fixture: one card per effect type (drop shadow, inner shadow, layer blur,
// background blur) plus a stroked outline rect, the canonical target for fills /
// strokes / effects rendering.
//
// Behavioral runs are HUMAN-GATED under the live WDIO stack; this file only has
// to typecheck under `pnpm --dir e2e check-types`. The scene is always located through
// ACCESSIBILITY (`editor.node(name)` / `editor.canvas`) — NEVER a pixel search.
//
// The baseline PNGs (`<spec>.e2e.snapshots/<visualBaselineKey>/<tag>.png`) and
// the mismatch tolerance are LIVE + human-reviewed; they are authored/updated
// by the gated runs, not committed by this spec.

describe("renderer visual — fills, strokes, and effects", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("captures every effect card and the stroked outline", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("renderer-canonical-effects");

    // AX-locate an effect card and the stroked rect so the effect + stroke
    // passes are materialized before capture.
    await editor.node("Drop shadow card");
    await editor.node("Stroked outline rect");
    await editor.canvas.matchVisual("renderer-fills-strokes-effects");
  });
});
