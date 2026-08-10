import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { E2E_SPECS_DIR } from "../../config/specCatalog.ts";
import {
  EXPLICIT_ONLY_SPECS,
  UnknownSuiteError,
  resolveSpecSelection,
  resolveSuiteCandidates,
  type SpecSelection,
} from "../../config/suites.ts";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/runtime/target.ts";

const ORDINARY_CREATION_SPECS = [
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
  'specs/editor/transforms/radial-preview.e2e.ts',
  'specs/editor/transforms/selection-transforms.e2e.ts',
] as const;

const ORDINARY_PRODUCT_SPECS = [
  ...ORDINARY_CREATION_SPECS,
  ...COMPONENT_OVERRIDE_SPECS,
  ...TRANSFORM_SPECS,
].toSorted();

test("components resolves the instance property override contracts", () => {
  assert.deepEqual(resolveSuiteCandidates("components"), COMPONENT_OVERRIDE_SPECS);
  assert.deepEqual(
    resolveSpecSelection({ kind: "suites", names: ["components"] }, WEB_TARGET),
    COMPONENT_OVERRIDE_SPECS,
  );
});

test("creation resolves deterministic concrete registry candidates", () => {
  assert.deepEqual(
    resolveSuiteCandidates("creation"),
    [...ORDINARY_CREATION_SPECS, ...NATIVE_GATES].toSorted(),
  );
});

test("smoke resolves exactly the complete Frame creation contract", () => {
  assert.deepEqual(resolveSuiteCandidates("smoke"), [FRAME_SPEC]);
  assert.deepEqual(
    resolveSpecSelection({ kind: "suites", names: ["smoke"] }, WEB_TARGET),
    [FRAME_SPEC],
  );
});

test("full and editor resolve all ordinary product contracts", () => {
  for (const name of ["full", "editor"] as const) {
    assert.deepEqual(
      resolveSpecSelection({ kind: "suites", names: [name] }, WEB_TARGET),
      ORDINARY_PRODUCT_SPECS,
      name,
    );
  }
});

test("multi-suite selection unions overlapping suites exactly once", () => {
  assert.deepEqual(
    resolveSpecSelection(
      {
        kind: "suites",
        names: ["full", "editor", "components", "creation", "smoke"],
      },
      WEB_TARGET,
    ),
    ORDINARY_PRODUCT_SPECS,
  );
});

test("multi-suite selection rejects an empty suite list defensively", () => {
  assert.throws(
    () =>
      resolveSpecSelection(
        { kind: "suites", names: [] } as unknown as SpecSelection,
        WEB_TARGET,
      ),
    /at least one suite/i,
  );
});

test("named suites exclude explicit-only gates", () => {
  assert.deepEqual(EXPLICIT_ONLY_SPECS, NATIVE_GATES);
  for (const name of [
    "full",
    "editor",
    "components",
    "creation",
    "smoke",
  ] as const) {
    const selected = resolveSpecSelection(
      { kind: "suites", names: [name] },
      MACOS_TARGET,
    );
    assert.deepEqual(
      selected.filter((spec) => EXPLICIT_ONLY_SPECS.includes(spec)),
      [],
      name,
    );
  }
});

test("explicit paths retain native pointer gates", () => {
  for (const path of NATIVE_GATES) {
    assert.deepEqual(
      resolveSpecSelection({ kind: "spec", path }, MACOS_TARGET),
      [path],
    );
  }
});

test("unknown suites list only current canonical names", () => {
  assert.throws(
    () => resolveSuiteCandidates("native"),
    (error: unknown) => {
      assert.ok(error instanceof UnknownSuiteError);
      assert.equal(error.suiteName, "native");
      assert.deepEqual(error.knownSuiteNames, [
        "full",
        "editor",
        "components",
        "creation",
        "smoke",
      ]);
      return true;
    },
  );
});

test("explicit spec paths outside E2E_SPECS_DIR are rejected", () => {
  const outsidePath = resolve(E2E_SPECS_DIR, "..", "outside.e2e.ts");

  assert.throws(
    () => resolveSpecSelection({ kind: "spec", path: outsidePath }, WEB_TARGET),
    /outside the E2E specs directory/,
  );
});
