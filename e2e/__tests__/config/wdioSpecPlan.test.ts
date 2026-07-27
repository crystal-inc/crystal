import assert from "node:assert/strict";
import test from "node:test";

import {
  parseWdioSpecPlan,
  serializeWdioSpecPlan,
} from "../../config/wdioSpecPlan.ts";
import { e2eSpec, type WdioSuiteSpecs } from "../../config/suites.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/runtime/target.ts";

const ordinarySpec = e2eSpec(
  "specs/editor/creation/create-shapes.e2e.ts",
);
const nativeGate = e2eSpec(
  "specs/editor/creation/native-pointer.gate.e2e.ts",
);
const validSpecs: WdioSuiteSpecs = [[ordinarySpec]];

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
    specs: [[ordinarySpec]],
  });

  assert.throws(
    () =>
      parseWdioSpecPlan(serialized, {
        target: WEB_TARGET,
        automationProfile: WEB_CHROMIUM_PROFILE,
      }),
    /target/i,
  );
  assert.throws(
    () =>
      parseWdioSpecPlan(serialized, {
        target: MACOS_TARGET,
        automationProfile: MACOS_MAC2_PROFILE,
      }),
    /automation profile/i,
  );
});

test("the plan rejects malformed envelopes and unknown specs", () => {
  for (const serialized of [
    "not-json",
    JSON.stringify({ version: 1 }),
    JSON.stringify({
      version: 1,
      targetId: WEB_TARGET.id,
      automationProfileId: WEB_CHROMIUM_PROFILE.id,
      specs: [[e2eSpec("specs/editor/missing.e2e.ts")]],
    }),
  ]) {
    assert.throws(
      () =>
        parseWdioSpecPlan(serialized, {
          target: WEB_TARGET,
          automationProfile: WEB_CHROMIUM_PROFILE,
        }),
      /invalid WDIO spec plan/i,
    );
  }
});

test("the plan requires exactly one non-empty resettable group", () => {
  for (const specs of [
    [],
    [[]],
    [[ordinarySpec], [ordinarySpec]],
    [[ordinarySpec, ordinarySpec]],
    [ordinarySpec],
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
      /empty|group|duplicate|resettable/i,
    );
  }
});

test("a plan cannot assign a spec to an ineligible automation profile", () => {
  const serialized = JSON.stringify({
    version: 1,
    targetId: MACOS_TARGET.id,
    automationProfileId: MACOS_MAC2_PROFILE.id,
    specs: [[nativeGate]],
  });

  assert.throws(
    () =>
      parseWdioSpecPlan(serialized, {
        target: MACOS_TARGET,
        automationProfile: MACOS_MAC2_PROFILE,
      }),
    /ineligible.*macos-mac2/i,
  );
});
