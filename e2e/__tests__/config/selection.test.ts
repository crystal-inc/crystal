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
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../harness/core/runtime/target.ts";

const ORDINARY_CREATION_SPEC =
  "specs/editor/creation/create-shapes.e2e.ts";
const NATIVE_GATES = [
  "specs/editor/creation/native-pointer.delivery.gate.e2e.ts",
  "specs/editor/creation/native-pointer.gate.e2e.ts",
] as const;

test("creation resolves deterministic concrete registry candidates", () => {
  assert.deepEqual(resolveSuiteCandidates("creation"), [
    ORDINARY_CREATION_SPEC,
    ...NATIVE_GATES,
  ]);
});

test("full, editor, and creation resolve the same ordinary product contract", () => {
  for (const name of ["full", "editor", "creation"] as const) {
    assert.deepEqual(
      resolveSpecSelection({ kind: "suites", names: [name] }, WEB_TARGET),
      [ORDINARY_CREATION_SPEC],
      name,
    );
  }
});

test("multi-suite selection unions overlapping suites exactly once", () => {
  assert.deepEqual(
    resolveSpecSelection(
      { kind: "suites", names: ["full", "editor", "creation"] },
      WEB_TARGET,
    ),
    [ORDINARY_CREATION_SPEC],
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
  for (const name of ["full", "editor", "creation"] as const) {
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
        "creation",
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
