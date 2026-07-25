import assert from "node:assert/strict";
import test from "node:test";

import {
  ANDROID_APPIUM_PROFILE,
  AUTOMATION_PROFILES,
  IOS_APPIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
  assertAutomationProfileTargets,
} from "../../../../harness/core/runtime/automationProfile.ts";
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../../harness/core/runtime/target.ts";

test("automation profiles identify backend independently from product target", () => {
  assert.deepEqual(Object.keys(AUTOMATION_PROFILES).sort(), [
    "android-appium",
    "ios-appium",
    "macos-embedded",
    "macos-mac2",
    "web-chromium",
  ]);
  assert.deepEqual(
    [
      WEB_CHROMIUM_PROFILE,
      MACOS_EMBEDDED_PROFILE,
      MACOS_MAC2_PROFILE,
      IOS_APPIUM_PROFILE,
      ANDROID_APPIUM_PROFILE,
    ].map(({ id, targetId }) => ({ id, targetId })),
    [
      { id: "web-chromium", targetId: WEB_TARGET.id },
      { id: "macos-embedded", targetId: MACOS_TARGET.id },
      { id: "macos-mac2", targetId: MACOS_TARGET.id },
      { id: "ios-appium", targetId: IOS_TARGET.id },
      { id: "android-appium", targetId: ANDROID_TARGET.id },
    ],
  );
});

test("a target/profile mismatch fails before harness construction", () => {
  assert.doesNotThrow(() =>
    assertAutomationProfileTargets(MACOS_EMBEDDED_PROFILE, MACOS_TARGET),
  );
  assert.throws(
    () => assertAutomationProfileTargets(MACOS_EMBEDDED_PROFILE, WEB_TARGET),
    /macos-embedded.*macos-metal.*web-chromium-wasm/,
  );
});
