import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  COMPOSED_SUITE_NAMES,
  EXPLICIT_ONLY_SPECS,
  FULL_SUITE_MEMBERS,
  PRIMARY_SUITES,
  PRIMARY_SUITE_NAMES,
  SPEC_ELIGIBILITY,
  SUITE_NAMES,
  e2eSpec,
  isSpecProfileEligible,
  isSpecTargetEligible,
  primarySuitesForSpec,
  requirementsForSpec,
  wdioSuitesForTarget,
} from "../../config/suites.ts";
import { E2E_SPECS_DIR, discoverSpecs } from "../../config/specCatalog.ts";
import { buildPrimarySuitePatterns } from "../../config/suitePatterns.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/runtime/target.ts";

const ORDINARY_SPECS = [
  "specs/editor/creation/create-arrow.e2e.ts",
  "specs/editor/creation/create-ellipse.e2e.ts",
  "specs/editor/creation/create-frame.e2e.ts",
  "specs/editor/creation/create-line.e2e.ts",
  "specs/editor/creation/create-polygon.e2e.ts",
  "specs/editor/creation/create-rectangle.e2e.ts",
  "specs/editor/creation/create-section.e2e.ts",
  "specs/editor/creation/create-slice.e2e.ts",
  "specs/editor/creation/create-star.e2e.ts",
  'specs/editor/creation/text/font-family-paint.e2e.ts',
  "specs/editor/creation/text/text-creation.e2e.ts",
  'specs/editor/creation/text/text-properties.bindings.e2e.ts',
  'specs/editor/creation/text/text-properties.capture.e2e.ts',
  'specs/editor/creation/text/text-properties.contexts.e2e.ts',
  'specs/editor/creation/text/text-properties.lifecycle.e2e.ts',
  'specs/editor/creation/text/text-properties.selection.e2e.ts',
  'specs/editor/creation/text/text-properties.session-fresh.e2e.ts',
  'specs/editor/creation/text/text-properties.session-parallel.e2e.ts',
  'specs/editor/creation/text/text-properties.session-reload.e2e.ts',
  'specs/editor/creation/text/text-properties.session-storage.e2e.ts',
  'specs/editor/creation/text/text-properties.transfer.e2e.ts',
  'specs/editor/creation/text/text-properties.values.e2e.ts',
] as const;
const FRAME_SPEC = "specs/editor/creation/create-frame.e2e.ts";
const COMPONENT_OVERRIDE_SPECS = [
  "specs/editor/components/instance-property-overrides/instance-property-overrides.collections.e2e.ts",
  "specs/editor/components/instance-property-overrides/instance-property-overrides.lifecycle.e2e.ts",
  "specs/editor/components/instance-property-overrides/instance-property-overrides.presence.e2e.ts",
  "specs/editor/components/instance-property-overrides/instance-property-overrides.propagation.e2e.ts",
  "specs/editor/components/instance-property-overrides/instance-property-overrides.rendering.e2e.ts",
] as const;
const NATIVE_GATES = [
  "specs/editor/creation/native-pointer.delivery.gate.e2e.ts",
  "specs/editor/creation/native-pointer.gate.e2e.ts",
] as const;
const TRANSFORM_SPECS = [
  'specs/editor/transforms/selection-transforms.e2e.ts',
] as const;
const ALL_PRODUCT_SPECS = [
  ...ORDINARY_SPECS,
  ...COMPONENT_OVERRIDE_SPECS,
  ...NATIVE_GATES,
  ...TRANSFORM_SPECS,
].toSorted();

function flattenEntries(entries: readonly (string | string[])[]): string[] {
  return entries.flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
}

test("the public taxonomy is exactly full -> editor -> components and creation -> smoke", () => {
  assert.deepEqual(PRIMARY_SUITE_NAMES, ["editor"]);
  assert.deepEqual(COMPOSED_SUITE_NAMES, [
    "full",
    "components",
    "creation",
    "smoke",
  ]);
  assert.deepEqual(SUITE_NAMES, [
    "full",
    "editor",
    "components",
    "creation",
    "smoke",
  ]);
  assert.deepEqual(FULL_SUITE_MEMBERS, ["editor"]);
  assert.deepEqual(PRIMARY_SUITES.editor, {
    dir: "specs/editor",
    cost: "cheap",
    expectedRed: false,
    execution: "resettable",
  });
});

test("discovery equals the intentionally retained product specs", () => {
  assert.deepEqual(discoverSpecs(), ALL_PRODUCT_SPECS);
});

test("every discovered spec belongs to exactly one real primary suite", () => {
  for (const spec of discoverSpecs()) {
    assert.deepEqual(primarySuitesForSpec(spec), ["editor"], spec);
  }
});

test("creation profile metadata and explicit native gates are registered", () => {
  assert.deepEqual(EXPLICIT_ONLY_SPECS, NATIVE_GATES);
  assert.deepEqual(Object.keys(SPEC_ELIGIBILITY), [
    "specs/editor/creation/create-ellipse.e2e.ts",
    "specs/editor/creation/create-frame.e2e.ts",
    "specs/editor/creation/create-polygon.e2e.ts",
    "specs/editor/creation/create-rectangle.e2e.ts",
    "specs/editor/creation/create-section.e2e.ts",
    "specs/editor/creation/create-slice.e2e.ts",
    "specs/editor/creation/create-star.e2e.ts",
    ...NATIVE_GATES,
    'specs/editor/creation/text/text-properties.session-parallel.e2e.ts',
    ...TRANSFORM_SPECS,
  ]);

  const web = wdioSuitesForTarget(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  for (const name of ["full", "editor", "creation"] as const) {
    const patterns = flattenEntries(web[name] ?? []);
    assert.ok(patterns.some((pattern) => pattern.includes("specs/editor")));
    for (const gate of NATIVE_GATES) {
      assert.ok(patterns.includes(`!${e2eSpec(gate)}`), `${name}: ${gate}`);
    }
  }
  assert.deepEqual(web.components, [
    [e2eSpec("specs/editor/components/**/*.e2e.ts")],
  ]);
  assert.deepEqual(web.smoke, [[e2eSpec(FRAME_SPEC)]]);
});

test("native gates are target-compatible but Embedded-profile-only", () => {
  for (const gate of NATIVE_GATES) {
    assert.equal(isSpecTargetEligible(MACOS_TARGET, gate), true);
    assert.equal(
      isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, gate),
      true,
    );
    assert.equal(
      isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, gate),
      false,
    );
    assert.deepEqual(requirementsForSpec(gate), []);
  }
});

test("suite pattern builder preserves future isolated/excluded grouping support", () => {
  const suiteGlob = e2eSpec("specs/editor/**/*.e2e.ts");
  const excluded = "specs/editor/example-excluded.e2e.ts";
  const isolated = "specs/editor/example-isolated.e2e.ts";

  assert.deepEqual(
    buildPrimarySuitePatterns({
      suiteGlob,
      execution: "resettable",
      excludedSpecs: new Set([excluded]),
      isolatedSpecs: [isolated],
      resolveSpec: e2eSpec,
    }),
    [
      [suiteGlob, `!${e2eSpec(excluded)}`, `!${e2eSpec(isolated)}`],
      e2eSpec(isolated),
    ],
  );
});

test("platform-specific specs never duplicate a shared semantic spec", () => {
  const specs = new Set(discoverSpecs());
  const suffix = /\.(web|macos|ios|android|windows)\.e2e\.ts$/;
  for (const spec of specs) {
    if (!suffix.test(spec)) continue;
    assert.equal(specs.has(spec.replace(suffix, ".e2e.ts")), false);
  }
});

test("retained product specs do not import product internals", () => {
  for (const spec of discoverSpecs()) {
    const source = readFileSync(resolve(E2E_SPECS_DIR, "..", spec), "utf8");
    assert.doesNotMatch(source, /packages\/client\/product|@repo\/product/);
  }
});
