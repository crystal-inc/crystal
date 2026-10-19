import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CAPABILITY_DEFINITIONS,
  INPUT_PROGRAM_ADAPTER_CAPABILITIES,
  AUTOMATION_PROFILE_ADAPTERS,
  accessibilityAdapterKey,
  adapterContractViolations,
  evidenceAdapterKey,
  fileAdapterKey,
  inputAdapterKey,
  sessionAdapterKey,
  supportsAutomationCapability,
  visualAdapterKey,
} from '../../../../harness/core/runtime/adapters.ts';
import type { InputCapability } from '../../../../harness/core/input/program.ts';
import {
  ANDROID_APPIUM_PROFILE,
  IOS_APPIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';

test('every harness capability is classified as adapter-backed or eligibility-only', () => {
  assert.deepEqual(Object.keys(CAPABILITY_DEFINITIONS).sort(), [
    'accessibility',
    'canvasPan',
    'deepLink',
    'failureEvidence',
    'fileImport',
    'keyboard',
    'macosShell',
    'multiTouch',
    'nativeClipboard',
    'nativeDialog',
    'nativeMenu',
    'nativeWindow',
    'permissionPrompt',
    'pointer',
    'scrollWheel',
    'sessionLifecycle',
    'touch',
    'visualComparison',
    'webPageExecution',
  ]);

  assert.deepEqual(CAPABILITY_DEFINITIONS.touch, { kind: 'eligibility' });
  assert.deepEqual(CAPABILITY_DEFINITIONS.canvasPan, {
    kind: 'eligibility',
  });
  assert.deepEqual(CAPABILITY_DEFINITIONS.pointer, {
    kind: 'adapter',
    slot: 'input',
  });
  assert.deepEqual(CAPABILITY_DEFINITIONS.failureEvidence, {
    kind: 'adapter',
    slot: 'evidence',
  });
});

test('every automation profile has one explicit adapter composition', () => {
  assert.deepEqual(adapterContractViolations(), []);
  assert.deepEqual(Object.keys(AUTOMATION_PROFILE_ADAPTERS).sort(), [
    'android-appium',
    'ios-appium',
    'macos-embedded',
    'macos-mac2',
    'web-chromium',
  ]);
  assert.deepEqual(AUTOMATION_PROFILE_ADAPTERS['web-chromium'], {
    accessibility: 'web-aria',
    input: {
      pointer: 'web-bidi',
      keyboard: 'web-bidi',
      scrollWheel: 'web-bidi',
    },
    file: 'web-upload',
    visual: 'web-wdio-visual',
    session: 'web-navigation',
    evidence: 'web-webdriver',
  });
  assert.deepEqual(AUTOMATION_PROFILE_ADAPTERS['macos-embedded'], {
    accessibility: 'web-aria',
    input: {
      pointer: 'macos-native-pointer',
      keyboard: 'macos-w3c',
      scrollWheel: 'macos-native-pointer',
    },
    session: 'embedded-reset',
    evidence: 'embedded-webdriver',
  });
  assert.deepEqual(AUTOMATION_PROFILE_ADAPTERS['macos-mac2'], {
    accessibility: 'macos-xctest',
    input: {
      pointer: 'macos-w3c',
      keyboard: 'macos-w3c',
      scrollWheel: 'macos-w3c',
    },
    file: 'macos-open-panel',
    visual: 'macos-png',
    native: 'macos-xctest-shell',
    session: 'appium-relaunch',
    evidence: 'macos-appium',
  });
});

test('focused boundaries resolve explicit platform adapters without fallbacks', () => {
  assert.equal(
    accessibilityAdapterKey(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    'web-aria',
  );
  assert.equal(
    accessibilityAdapterKey(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    'web-aria',
  );
  assert.equal(
    accessibilityAdapterKey(MACOS_TARGET, MACOS_MAC2_PROFILE),
    'macos-xctest',
  );
  assert.equal(
    accessibilityAdapterKey(IOS_TARGET, IOS_APPIUM_PROFILE),
    'ios-xctest',
  );
  assert.equal(
    accessibilityAdapterKey(ANDROID_TARGET, ANDROID_APPIUM_PROFILE),
    'android-uiautomator',
  );

  assert.equal(
    inputAdapterKey(WEB_TARGET, WEB_CHROMIUM_PROFILE, 'pointer'),
    'web-bidi',
  );
  assert.equal(
    inputAdapterKey(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, 'pointer'),
    'macos-native-pointer',
  );
  assert.equal(
    inputAdapterKey(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, 'keyboard'),
    'macos-w3c',
  );
  assert.equal(
    inputAdapterKey(IOS_TARGET, IOS_APPIUM_PROFILE, 'multiTouch'),
    'appium-touch',
  );
  assert.equal(
    inputAdapterKey(ANDROID_TARGET, ANDROID_APPIUM_PROFILE, 'pointer'),
    'appium-touch',
  );

  assert.equal(fileAdapterKey(WEB_TARGET, WEB_CHROMIUM_PROFILE), 'web-upload');
  assert.equal(
    fileAdapterKey(MACOS_TARGET, MACOS_MAC2_PROFILE),
    'macos-open-panel',
  );
  assert.equal(
    visualAdapterKey(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    'web-wdio-visual',
  );
  assert.equal(visualAdapterKey(MACOS_TARGET, MACOS_MAC2_PROFILE), 'macos-png');
  assert.equal(
    sessionAdapterKey(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    'web-navigation',
  );
  assert.equal(
    sessionAdapterKey(IOS_TARGET, IOS_APPIUM_PROFILE),
    'appium-relaunch',
  );
  assert.equal(
    evidenceAdapterKey(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    'web-webdriver',
  );
  assert.equal(
    evidenceAdapterKey(ANDROID_TARGET, ANDROID_APPIUM_PROFILE),
    'android-appium',
  );
});

test('every input program capability maps explicitly and totally through generic input adapters', () => {
  const programCapabilities = [
    'pointer',
    'keyboard',
    'scrollWheel',
  ] as const satisfies readonly InputCapability[];
  assert.deepEqual(INPUT_PROGRAM_ADAPTER_CAPABILITIES, {
    pointer: 'pointer',
    keyboard: 'keyboard',
    scrollWheel: 'scrollWheel',
  });

  assert.deepEqual(
    programCapabilities.map((capability) =>
      inputAdapterKey(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        INPUT_PROGRAM_ADAPTER_CAPABILITIES[capability],
      ),
    ),
    ['web-bidi', 'web-bidi', 'web-bidi'],
  );
  assert.deepEqual(
    programCapabilities.map((capability) =>
      inputAdapterKey(
        MACOS_TARGET,
        MACOS_MAC2_PROFILE,
        INPUT_PROGRAM_ADAPTER_CAPABILITIES[capability],
      ),
    ),
    ['macos-w3c', 'macos-w3c', 'macos-w3c'],
  );
});

test('requesting an unsupported adapter-backed capability preserves the shared typed error', () => {
  assert.throws(
    () => fileAdapterKey(IOS_TARGET, IOS_APPIUM_PROFILE),
    (error: unknown) =>
      error instanceof Error &&
      error.name === 'CapabilityUnavailableError' &&
      error.message.includes('"fileImport"') &&
      error.message.includes(IOS_TARGET.id),
  );
});

test('embedded eligibility requires a registered adapter as well as product support', () => {
  assert.throws(
    () => fileAdapterKey(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    /No file adapter registered.*macos-embedded/,
  );
  assert.throws(
    () => visualAdapterKey(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    /No visual adapter registered.*macos-embedded/,
  );
});

test('native macOS capabilities are owned by Mac2 and never leak to embedded automation', () => {
  const nativeCapabilities = [
    'macosShell',
    'nativeWindow',
    'nativeMenu',
    'nativeClipboard',
    'nativeDialog',
    'deepLink',
    'permissionPrompt',
  ] as const;

  for (const capability of nativeCapabilities) {
    assert.equal(
      supportsAutomationCapability(
        MACOS_TARGET,
        MACOS_MAC2_PROFILE,
        capability,
      ),
      true,
      `Mac2 should expose ${capability}`,
    );
    assert.equal(
      supportsAutomationCapability(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        capability,
      ),
      false,
      `embedded automation must not expose ${capability}`,
    );
  }
});
