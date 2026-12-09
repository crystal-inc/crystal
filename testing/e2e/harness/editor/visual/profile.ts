import { browser } from '@wdio/globals';

import { executionDefaultsFor } from '../../../config/executionProfile.ts';
import {
  visualAdapterKey,
  type VisualAdapterKey,
} from '../../core/runtime/adapters.ts';
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from '../../core/runtime/target.ts';
import type { AutomationProfile } from '../../core/runtime/automationProfile.ts';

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
  readonly theme: 'light' | 'dark';
  /** BCP-47 locale pinned so glyph shaping and any locale-formatted text match. */
  readonly locale: string;
  /** Build-level: only bundled fonts, so no network fetch perturbs glyphs. */
  readonly bundledFontsOnly: boolean;
  /** Build-level: motion disabled, so no mid-animation frame is captured. */
  readonly animationsDisabled: boolean;
}

function defineVisualProfile(
  target: Readonly<E2ETarget>,
  window: VisualPixelSize,
): VisualProfile {
  const execution = executionDefaultsFor(target);
  return Object.freeze({
    window: Object.freeze({ ...window }),
    viewport: execution.viewport,
    canvas: execution.viewport,
    devicePixelRatio: execution.devicePixelRatio,
    theme: execution.theme,
    locale: execution.locale,
    bundledFontsOnly: true,
    animationsDisabled: true,
  });
}

// Window ownership is editor-visual-specific. Viewport/DPR/locale/theme come
// from the general execution profile, so config never depends on this module.
const WEB_VISUAL_PROFILE = defineVisualProfile(WEB_TARGET, {
  // Matches the `--window-size=1200,800` Chromium arg in `config/targets/web.ts`.
  width: 1200,
  height: 800,
});
const MACOS_VISUAL_PROFILE = defineVisualProfile(MACOS_TARGET, {
  // Owned by the built Tauri shell; Appium does not fake a native resize.
  width: 1280,
  height: 832,
});
const IOS_VISUAL_PROFILE = defineVisualProfile(IOS_TARGET, {
  width: 834,
  height: 1210,
});
const ANDROID_VISUAL_PROFILE = defineVisualProfile(ANDROID_TARGET, {
  // Placeholder until the Android product host/emulator exists.
  width: 412,
  height: 915,
});

export const VISUAL_PROFILES: Readonly<Record<E2ETarget['id'], VisualProfile>> =
  Object.freeze({
    'web-chromium-wasm': WEB_VISUAL_PROFILE,
    'macos-metal': MACOS_VISUAL_PROFILE,
    'ios-simulator': IOS_VISUAL_PROFILE,
    'android-emulator': ANDROID_VISUAL_PROFILE,
  });

/** The deterministic capture profile for a target. */
export function visualProfileFor(target: Readonly<E2ETarget>): VisualProfile {
  return VISUAL_PROFILES[target.id];
}

type VisualProfileApplier = (profile: VisualProfile) => Promise<void>;

const VISUAL_PROFILE_APPLIERS = Object.freeze({
  'web-wdio-visual': async (profile) => {
    await browser.setWindowSize(profile.window.width, profile.window.height);
    await browser.setViewport({
      width: profile.viewport.width,
      height: profile.viewport.height,
      devicePixelRatio: profile.devicePixelRatio,
    });
    await browser.emulate('colorScheme', profile.theme);
  },
  // Native capture conditions are build/session invariants. Pretending to set
  // them through a browser API would make the recorded baseline dishonest.
  'macos-png': async () => {},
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
  automationProfile: Readonly<AutomationProfile>,
): Promise<VisualProfile> {
  const profile = visualProfileFor(target);
  await VISUAL_PROFILE_APPLIERS[visualAdapterKey(target, automationProfile)](
    profile,
  );
  return profile;
}
