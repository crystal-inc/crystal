import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  applyVisualProfile,
  visualProfileFor,
} from '../../../../harness/editor/visual/profile.ts';

/**
 * A `browser` that records the runtime capture knobs `applyVisualProfile` pins
 * (window size / CSS viewport + DPR / color scheme) so the pinning is asserted
 * at the WDIO boundary — the same mock style the other unit tests use.
 */
function installRecordingBrowser(): {
  readonly calls: string[];
  readonly windowSizes: [number, number][];
  readonly viewports: unknown[];
  readonly colorSchemes: unknown[];
} {
  const calls: string[] = [];
  const windowSizes: [number, number][] = [];
  const viewports: unknown[] = [];
  const colorSchemes: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async setWindowSize(width: number, height: number) {
        calls.push('setWindowSize');
        windowSizes.push([width, height]);
      },
      async setViewport(viewport: unknown) {
        calls.push('setViewport');
        viewports.push(viewport);
      },
      async emulate(feature: string, value: unknown) {
        calls.push(`emulate:${feature}`);
        colorSchemes.push(value);
      },
    },
    false,
  );
  return { calls, windowSizes, viewports, colorSchemes };
}

for (const target of [
  WEB_TARGET,
  MACOS_TARGET,
  IOS_TARGET,
  ANDROID_TARGET,
] as const) {
  test(`visual profile for ${target.id} is internally consistent`, () => {
    const profile = visualProfileFor(target);

    assert.ok(profile.devicePixelRatio > 0);
    for (const size of [profile.window, profile.viewport, profile.canvas]) {
      assert.ok(size.width > 0 && size.height > 0);
    }
    // The full-bleed canvas surface tracks the CSS viewport (panels float over
    // it as glass chrome), so those two sizes must agree.
    assert.deepEqual(profile.canvas, profile.viewport);
    // The OS window is never smaller than the viewport it hosts.
    assert.ok(profile.window.width >= profile.viewport.width);
    assert.ok(profile.window.height >= profile.viewport.height);
    // Capture-determinism invariants every baseline was recorded against.
    assert.equal(profile.bundledFontsOnly, true);
    assert.equal(profile.animationsDisabled, true);
    assert.ok(profile.theme === 'light' || profile.theme === 'dark');
  });
}

test('iOS profile matches the configured iPad Pro 11-inch simulator', () => {
  const profile = visualProfileFor(IOS_TARGET);

  assert.deepEqual(profile.window, { width: 834, height: 1210 });
  assert.deepEqual(profile.viewport, { width: 834, height: 1210 });
  assert.equal(profile.devicePixelRatio, 2);
});

test('applyVisualProfile pins window, viewport, dpr, and theme on the web target', async () => {
  const recording = installRecordingBrowser();

  const profile = await applyVisualProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);

  // Returns the SAME reviewed profile object it pinned.
  assert.equal(profile, visualProfileFor(WEB_TARGET));
  assert.deepEqual(recording.calls, [
    'setWindowSize',
    'setViewport',
    'emulate:colorScheme',
  ]);
  assert.deepEqual(recording.windowSizes, [
    [profile.window.width, profile.window.height],
  ]);
  assert.deepEqual(recording.viewports, [
    {
      width: profile.viewport.width,
      height: profile.viewport.height,
      devicePixelRatio: profile.devicePixelRatio,
    },
  ]);
  assert.deepEqual(recording.colorSchemes, [profile.theme]);
});

test('applyVisualProfile is a documented no-op on the native macOS target', async () => {
  const recording = installRecordingBrowser();

  const profile = await applyVisualProfile(MACOS_TARGET, MACOS_MAC2_PROFILE);

  // The built native app owns its window + theme, so nothing is pinned at
  // runtime — but the reviewed profile is still returned.
  assert.equal(profile, visualProfileFor(MACOS_TARGET));
  assert.deepEqual(recording.calls, []);
});
