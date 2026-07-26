import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Renderer-canonical VISUAL suite — captures the
// `renderer-canonical-text-images` fixture: typography samples (heading + body)
// plus an image node, the canonical target for the text/image render pipeline.
//
// Behavioral runs are HUMAN-GATED under the live WDIO stack; this file only has
// to typecheck under `pnpm --dir e2e check-types`. The scene is always located through
// ACCESSIBILITY (`editor.node(name)` / `editor.canvas`) — NEVER a pixel search.
//
// The baseline PNGs (`<spec>.e2e.snapshots/<visualBaselineKey>/<tag>.png`) and
// the mismatch tolerance are LIVE + human-reviewed; they are authored/updated
// by the gated runs, not committed by this spec.

describe("renderer visual — text and images", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("captures the typography samples and image node", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("renderer-canonical-text-images");

    // AX-locate a text sample and the image so glyph layout + the raster are
    // materialized before capture.
    await editor.node("Typography heading sample");
    await editor.node("Canonical sample image");
    await editor.canvas.matchVisual("renderer-text-images");
  });
});
