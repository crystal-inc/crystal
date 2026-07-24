import assert from "node:assert/strict";
import test from "node:test";

import {
  CAPABILITY_DEFINITIONS,
  SEQUENCE_INPUT_ADAPTER_CAPABILITIES,
  TARGET_ADAPTERS,
  accessibilityAdapterKey,
  adapterContractViolations,
  evidenceAdapterKey,
  fileAdapterKey,
  inputAdapterKey,
  sessionAdapterKey,
  visualAdapterKey,
} from "../../../../harness/core/runtime/adapters.ts";
import type { SequenceCapability } from "../../../../harness/core/input/sequence.ts";
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../../harness/core/runtime/target.ts";

test("every harness capability is classified as adapter-backed or eligibility-only", () => {
  assert.deepEqual(Object.keys(CAPABILITY_DEFINITIONS).sort(), [
    "accessibility",
    "canvasPan",
    "deepLink",
    "failureEvidence",
    "fileImport",
    "keyboard",
    "macosShell",
    "multiTouch",
    "nativeClipboard",
    "nativeDialog",
    "nativeMenu",
    "nativeWindow",
    "permissionPrompt",
    "pointer",
    "scrollWheel",
    "sessionLifecycle",
    "touch",
    "visualComparison",
    "webPageExecution",
  ]);

  assert.deepEqual(CAPABILITY_DEFINITIONS.touch, { kind: "eligibility" });
  assert.deepEqual(CAPABILITY_DEFINITIONS.canvasPan, {
    kind: "eligibility",
  });
  assert.deepEqual(CAPABILITY_DEFINITIONS.pointer, {
    kind: "adapter",
    slot: "input",
  });
  assert.deepEqual(CAPABILITY_DEFINITIONS.failureEvidence, {
    kind: "adapter",
    slot: "evidence",
  });
});

test("every adapter-backed capability declared by every target has exactly one registration", () => {
  assert.deepEqual(adapterContractViolations(), []);
  assert.deepEqual(Object.keys(TARGET_ADAPTERS).sort(), [
    ANDROID_TARGET.id,
    IOS_TARGET.id,
    MACOS_TARGET.id,
    WEB_TARGET.id,
  ]);
});

test("focused boundaries resolve explicit platform adapters without fallbacks", () => {
  assert.equal(accessibilityAdapterKey(WEB_TARGET), "web-aria");
  assert.equal(accessibilityAdapterKey(MACOS_TARGET), "macos-xctest");
  assert.equal(accessibilityAdapterKey(IOS_TARGET), "ios-xctest");
  assert.equal(accessibilityAdapterKey(ANDROID_TARGET), "android-uiautomator");

  assert.equal(inputAdapterKey(WEB_TARGET, "pointer"), "web-bidi");
  assert.equal(inputAdapterKey(MACOS_TARGET, "keyboard"), "macos-w3c");
  assert.equal(inputAdapterKey(IOS_TARGET, "multiTouch"), "appium-touch");
  assert.equal(inputAdapterKey(ANDROID_TARGET, "pointer"), "appium-touch");

  assert.equal(fileAdapterKey(WEB_TARGET), "web-upload");
  assert.equal(fileAdapterKey(MACOS_TARGET), "macos-open-panel");
  assert.equal(visualAdapterKey(WEB_TARGET), "web-wdio-visual");
  assert.equal(visualAdapterKey(MACOS_TARGET), "macos-png");
  assert.equal(sessionAdapterKey(WEB_TARGET), "web-navigation");
  assert.equal(sessionAdapterKey(IOS_TARGET), "appium-relaunch");
  assert.equal(evidenceAdapterKey(WEB_TARGET), "web-webdriver");
  assert.equal(evidenceAdapterKey(ANDROID_TARGET), "android-appium");
});

test("every sequence capability maps explicitly and totally through generic input adapters", () => {
  const sequenceCapabilities = [
    "pointer",
    "keyboard",
    "scrollWheel",
  ] as const satisfies readonly SequenceCapability[];
  assert.deepEqual(SEQUENCE_INPUT_ADAPTER_CAPABILITIES, {
    pointer: "pointer",
    keyboard: "keyboard",
    scrollWheel: "scrollWheel",
  });

  assert.deepEqual(
    sequenceCapabilities.map((capability) =>
      inputAdapterKey(
        WEB_TARGET,
        SEQUENCE_INPUT_ADAPTER_CAPABILITIES[capability],
      ),
    ),
    ["web-bidi", "web-bidi", "web-bidi"],
  );
  assert.deepEqual(
    sequenceCapabilities.map((capability) =>
      inputAdapterKey(
        MACOS_TARGET,
        SEQUENCE_INPUT_ADAPTER_CAPABILITIES[capability],
      ),
    ),
    ["macos-w3c", "macos-w3c", "macos-w3c"],
  );
});

test("requesting an unsupported adapter-backed capability preserves the shared typed error", () => {
  assert.throws(
    () => fileAdapterKey(IOS_TARGET),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "CapabilityUnavailableError" &&
      error.message.includes('"fileImport"') &&
      error.message.includes(IOS_TARGET.id),
  );
});
