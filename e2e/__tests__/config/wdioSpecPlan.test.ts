import assert from "node:assert/strict";
import test from "node:test";

import {
  parseWdioSpecPlan,
  serializeWdioSpecPlan,
} from "../../config/wdioSpecPlan.ts";
import {
  e2eSpec,
  resolveSpecSelection,
  type WdioSuiteSpecs,
} from "../../config/suites.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/runtime/target.ts";

const resettableSpec = e2eSpec("specs/editor/auto-layout-constraints.e2e.ts");
const isolatedSpec = e2eSpec("specs/editor/persistence.e2e.ts");
const validSpecs: WdioSuiteSpecs = [[resettableSpec], isolatedSpec];

test("an exact WDIO spec plan round-trips without changing grouping", () => {
  const serialized = serializeWdioSpecPlan({
    target: WEB_TARGET,
    automationProfile: WEB_CHROMIUM_PROFILE,
    specs: validSpecs,
  });

  assert.deepEqual(
    parseWdioSpecPlan(serialized, {
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
    }),
    validSpecs,
  );
});

test("a WDIO spec plan is bound to exactly one target and automation profile", () => {
  const serialized = serializeWdioSpecPlan({
    target: MACOS_TARGET,
    automationProfile: MACOS_EMBEDDED_PROFILE,
    specs: [[resettableSpec]],
  });

  assert.throws(
    () =>
      parseWdioSpecPlan(serialized, {
        target: WEB_TARGET,
        automationProfile: WEB_CHROMIUM_PROFILE,
      }),
    /target.*macos-metal.*web-chromium-wasm/i,
  );
  assert.throws(
    () =>
      parseWdioSpecPlan(serialized, {
        target: MACOS_TARGET,
        automationProfile: MACOS_MAC2_PROFILE,
      }),
    /automation profile.*macos-embedded.*macos-mac2/i,
  );
});

test("malformed plans and unknown envelope fields are rejected", () => {
  for (const serialized of [
    "{",
    "null",
    "[]",
    JSON.stringify({
      version: 1,
      targetId: WEB_TARGET.id,
      automationProfileId: WEB_CHROMIUM_PROFILE.id,
      specs: validSpecs,
      unexpected: true,
    }),
    JSON.stringify({
      version: 2,
      targetId: WEB_TARGET.id,
      automationProfileId: WEB_CHROMIUM_PROFILE.id,
      specs: validSpecs,
    }),
    JSON.stringify({
      version: 1,
      targetId: WEB_TARGET.id,
      automationProfileId: WEB_CHROMIUM_PROFILE.id,
      specs: [],
    }),
  ]) {
    assert.throws(
      () =>
        parseWdioSpecPlan(serialized, {
          target: WEB_TARGET,
          automationProfile: WEB_CHROMIUM_PROFILE,
        }),
      /WDIO spec plan/i,
    );
  }
});

test("plans accept only canonical discovered files, never globs, negations, relative paths, or duplicates", () => {
  const invalidSpecs: readonly WdioSuiteSpecs[] = [
    [[e2eSpec("specs/editor/**/*.e2e.ts")]],
    [[`!${resettableSpec}`]],
    [["specs/editor/auto-layout-constraints.e2e.ts"]],
    [[e2eSpec("specs/editor/not-present.e2e.ts")]],
    [[resettableSpec, resettableSpec]],
  ];

  for (const specs of invalidSpecs) {
    const serialized = JSON.stringify({
      version: 1,
      targetId: WEB_TARGET.id,
      automationProfileId: WEB_CHROMIUM_PROFILE.id,
      specs,
    });
    assert.throws(
      () =>
        parseWdioSpecPlan(serialized, {
          target: WEB_TARGET,
          automationProfile: WEB_CHROMIUM_PROFILE,
        }),
      /canonical discovered|duplicate/i,
    );
  }
});

test("plans preserve resettable groups and isolated standalone entries", () => {
  for (const specs of [
    [resettableSpec],
    [[isolatedSpec]],
    [[resettableSpec], [isolatedSpec]],
    [[resettableSpec], [resettableSpec]],
  ] satisfies readonly WdioSuiteSpecs[]) {
    const serialized = JSON.stringify({
      version: 1,
      targetId: WEB_TARGET.id,
      automationProfileId: WEB_CHROMIUM_PROFILE.id,
      specs,
    });
    assert.throws(
      () =>
        parseWdioSpecPlan(serialized, {
          target: WEB_TARGET,
          automationProfile: WEB_CHROMIUM_PROFILE,
        }),
      /resettable|isolated|group/i,
    );
  }
});

test("a plan cannot assign a spec to an ineligible automation profile", () => {
  const nativeSpec = resolveSpecSelection(
    { kind: "suites", names: ["macos-shell"] },
    MACOS_TARGET,
  )[0];
  assert.ok(nativeSpec);
  const serialized = JSON.stringify({
    version: 1,
    targetId: MACOS_TARGET.id,
    automationProfileId: MACOS_EMBEDDED_PROFILE.id,
    specs: [e2eSpec(nativeSpec)],
  });

  assert.throws(
    () =>
      parseWdioSpecPlan(serialized, {
        target: MACOS_TARGET,
        automationProfile: MACOS_EMBEDDED_PROFILE,
      }),
    /ineligible.*macos-embedded/i,
  );
});
