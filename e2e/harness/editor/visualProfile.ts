import { browser } from "@wdio/globals";

import { visualAdapterKey, type VisualAdapterKey } from "../core/adapters.js";
import type { E2ETarget } from "../core/target.js";

/**
 * Deterministic capture profile for the renderer-canonical visual suite.
 *
 * A visual baseline is only meaningful if every capture is taken under the exact
 * same conditions, so this module pins them in ONE typed place instead of
 * scattering `setWindowSize` / theme / DPR calls across specs. Each field is a
 * capture invariant the LIVE, human-reviewed baselines were recorded against;
 * `applyVisualProfile` pins the runtime-actionable subset before a spec captures.
 *
 * Split by which layer owns the invariant:
 *   - Runtime-pinned (WEB only, via WebDriver BiDi): `window`, `viewport`,
 *     `devicePixelRatio`, `theme` — `applyVisualProfile` sets these each run.
 *   - Build-level: `bundledFontsOnly` + `animationsDisabled` come from the
 *     `build:e2e` bundle (no network font fetch, motion off), and `locale` from
 *     the browser/app launch — described here so the human baseline reviewer can
 *     confirm them, not re-applied at runtime.
 *
 * On the native macOS shell the window, DPR, and theme are owned by the built
 * app plus its Appium capabilities, so there the whole profile is the reviewed
 * invariant rather than a runtime call (see `applyVisualProfile`).
 */

export interface VisualPixelSize {
  readonly width: number;
  readonly height: number;
}

export interface VisualProfile {
  /** OS window size in px (includes browser chrome on web). */
  readonly window: VisualPixelSize;
  /** CSS layout viewport in px — the page's deterministic paint area. */
  readonly viewport: VisualPixelSize;
  /**
   * Expected canvas capture surface in px. In this editor the canvas is
   * full-bleed with the panels floating over it as glass chrome, so the surface
   * tracks the viewport; kept explicit so the baseline reviewer has the pinned
   * dimensions the `matchVisual` element screenshot is compared at.
   */
  readonly canvas: VisualPixelSize;
  /** Pixel ratio pinned for pixel-stable capture (avoids retina 1×/2× drift). */
  readonly devicePixelRatio: number;
  /** Color scheme the scene is captured under. */
  readonly theme: "light" | "dark";
  /** BCP-47 locale pinned so glyph shaping and any locale-formatted text match. */
  readonly locale: string;
  /** Build-level: only bundled fonts, so no network fetch perturbs glyphs. */
  readonly bundledFontsOnly: boolean;
  /** Build-level: motion disabled, so no mid-animation frame is captured. */
  readonly animationsDisabled: boolean;
}

const WEB_VISUAL_PROFILE: VisualProfile = Object.freeze({
  // Matches the `--window-size=1200,800` Chromium arg in `config/wdio.web.ts`.
  window: Object.freeze({ width: 1200, height: 800 }),
  viewport: Object.freeze({ width: 1200, height: 720 }),
  canvas: Object.freeze({ width: 1200, height: 720 }),
  devicePixelRatio: 1,
  theme: "light",
  locale: "en-US",
  bundledFontsOnly: true,
  animationsDisabled: true,
});

const MACOS_VISUAL_PROFILE: VisualProfile = Object.freeze({
  // Owned by the built Tauri shell + Appium capabilities — nominal values the
  // human baseline pass confirms; `applyVisualProfile` does NOT resize the
  // native window.
  window: Object.freeze({ width: 1280, height: 832 }),
  viewport: Object.freeze({ width: 1280, height: 832 }),
  canvas: Object.freeze({ width: 1280, height: 832 }),
  devicePixelRatio: 2,
  theme: "light",
  locale: "en-US",
  bundledFontsOnly: true,
  animationsDisabled: true,
});

// PLACEHOLDER nominal profiles for the future mobile targets. Mobile visual
// baselines are recorded ON-DEVICE (human-gated), so — exactly like the macOS
// profile's "nominal values the human baseline pass confirms" — these are the
// reviewer's starting invariants, not runtime-applied capture settings. Revise
// with the real captured dimensions when mobile visual baselines land.
const IOS_VISUAL_PROFILE: VisualProfile = Object.freeze({
  window: Object.freeze({ width: 393, height: 852 }), // iPhone-class logical pt
  viewport: Object.freeze({ width: 393, height: 852 }),
  canvas: Object.freeze({ width: 393, height: 852 }),
  devicePixelRatio: 3,
  theme: "light",
  locale: "en-US",
  bundledFontsOnly: true,
  animationsDisabled: true,
});

const ANDROID_VISUAL_PROFILE: VisualProfile = Object.freeze({
  window: Object.freeze({ width: 412, height: 915 }), // Pixel-class logical px
  viewport: Object.freeze({ width: 412, height: 915 }),
  canvas: Object.freeze({ width: 412, height: 915 }),
  devicePixelRatio: 2.625,
  theme: "light",
  locale: "en-US",
  bundledFontsOnly: true,
  animationsDisabled: true,
});

export const VISUAL_PROFILES: Readonly<Record<E2ETarget["id"], VisualProfile>> =
  Object.freeze({
    "web-chromium-wasm": WEB_VISUAL_PROFILE,
    "macos-metal": MACOS_VISUAL_PROFILE,
    "ios-simulator": IOS_VISUAL_PROFILE,
    "android-emulator": ANDROID_VISUAL_PROFILE,
  });

/** The deterministic capture profile for a target. */
export function visualProfileFor(target: Readonly<E2ETarget>): VisualProfile {
  return VISUAL_PROFILES[target.id];
}

type VisualProfileApplier = (profile: VisualProfile) => Promise<void>;

const VISUAL_PROFILE_APPLIERS = Object.freeze({
  "web-wdio-visual": async (profile) => {
    await browser.setWindowSize(profile.window.width, profile.window.height);
    await browser.setViewport({
      width: profile.viewport.width,
      height: profile.viewport.height,
      devicePixelRatio: profile.devicePixelRatio,
    });
    await browser.emulate("colorScheme", profile.theme);
  },
  // Native capture conditions are build/session invariants. Pretending to set
  // them through a browser API would make the recorded baseline dishonest.
  "macos-png": async () => {},
} satisfies Readonly<Record<VisualAdapterKey, VisualProfileApplier>>);

/**
 * Pin the runtime-actionable capture conditions for `target` and return the full
 * profile (so a caller can assert against the reviewed invariants if it wants).
 *
 * WEB pins window size, CSS viewport + DPR, and color scheme through the
 * BiDi-backed `browser` commands. The native macOS shell exposes none of these
 * as runtime knobs (the app owns its window + theme), so there this is a
 * documented no-op — never a silently-faked resize.
 */
export async function applyVisualProfile(
  target: Readonly<E2ETarget>,
): Promise<VisualProfile> {
  const profile = visualProfileFor(target);
  await VISUAL_PROFILE_APPLIERS[visualAdapterKey(target)](profile);
  return profile;
}
