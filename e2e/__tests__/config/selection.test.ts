import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { E2E_SPECS_DIR, discoverSpecs } from "../../config/specCatalog.ts";
import {
  EXPLICIT_ONLY_SPECS,
  QUARANTINE,
  UnavailableSpecError,
  UnavailableSuiteError,
  UnknownSuiteError,
  resolveSpecSelection,
  resolveSuiteCandidates,
  type SpecSelection,
} from "../../config/suites.ts";
import {
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from "../../harness/core/runtime/target.ts";

test("creation resolves deterministic concrete registry candidates", () => {
  assert.deepEqual(
    resolveSuiteCandidates("creation").filter(
      (spec) => !spec.includes("native-pointer"),
    ),
    ["specs/editor/creation/create-shapes.e2e.ts"],
  );
  assert.deepEqual(resolveSuiteCandidates("creation"), [
    "specs/editor/creation/create-shapes.e2e.ts",
    "specs/editor/creation/native-pointer.delivery.gate.e2e.ts",
    "specs/editor/creation/native-pointer.gate.e2e.ts",
  ]);
});

test("multi-suite selection unions overlapping suites exactly once", () => {
  const editor = resolveSpecSelection(
    { kind: "suites", names: ["editor"] },
    WEB_TARGET,
  );

  assert.deepEqual(
    resolveSpecSelection(
      { kind: "suites", names: ["editor", "creation"] },
      WEB_TARGET,
    ),
    editor,
  );
});

test("multi-suite selection follows stable catalog order rather than picker order", () => {
  const app = resolveSpecSelection(
    { kind: "suites", names: ["app"] },
    WEB_TARGET,
  );
  const editor = resolveSpecSelection(
    { kind: "suites", names: ["editor"] },
    WEB_TARGET,
  );
  const selected = new Set([...app, ...editor]);

  assert.deepEqual(
    resolveSpecSelection(
      { kind: "suites", names: ["app", "editor"] },
      WEB_TARGET,
    ),
    discoverSpecs().filter((spec) => selected.has(spec)),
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
  for (const name of ["creation", "editor", "full"] as const) {
    const selected = resolveSpecSelection(
      { kind: "suites", names: [name] },
      WEB_TARGET,
    );
    assert.deepEqual(
      selected.filter((spec) =>
        (EXPLICIT_ONLY_SPECS as readonly string[]).includes(spec),
      ),
      [],
      name,
    );
  }
});

test("explicit spec paths retain explicit-only gates", () => {
  const path = "specs/editor/creation/native-pointer.gate.e2e.ts";

  assert.deepEqual(resolveSpecSelection({ kind: "spec", path }, WEB_TARGET), [
    path,
  ]);
});

test("an explicit target-ineligible spec throws a typed preflight error", () => {
  const path = "specs/performance/accessibility-scale.e2e.ts";

  assert.throws(
    () => resolveSpecSelection({ kind: "spec", path }, MACOS_TARGET),
    (error: unknown) => {
      assert.ok(error instanceof UnavailableSpecError);
      assert.equal(error.specPath, path);
      assert.equal(error.targetId, MACOS_TARGET.id);
      assert.match(error.message, /accessibility-scale/);
      assert.match(error.message, /macos-metal/);
      return true;
    },
  );
});

test("full excludes future and quarantined specs", () => {
  const candidates = resolveSuiteCandidates("full");

  assert.deepEqual(
    candidates.filter((spec) => spec.startsWith("specs/future/")),
    [],
  );
  assert.deepEqual(
    candidates.filter((spec) =>
      (QUARANTINE as readonly string[]).includes(spec),
    ),
    [],
  );
});

test("macOS target filtering removes web-only performance specs", () => {
  const selected = resolveSpecSelection(
    { kind: "suites", names: ["full"] },
    MACOS_TARGET,
  );

  assert.deepEqual(
    selected.filter((spec) => spec.startsWith("specs/performance/")),
    [],
  );
});

test("a partially eligible suite retains its eligible candidates", () => {
  const selected = resolveSpecSelection(
    { kind: "suites", names: ["editor"] },
    IOS_TARGET,
  );

  assert.ok(selected.includes("specs/editor/creation/create-shapes.e2e.ts"));
  assert.ok(!selected.includes("specs/editor/selection.e2e.ts"));
  assert.ok(selected.length < resolveSuiteCandidates("editor").length);
});

test("a wholly unavailable suite throws a typed error", () => {
  assert.throws(
    () =>
      resolveSpecSelection(
        { kind: "suites", names: ["performance"] },
        MACOS_TARGET,
      ),
    (error: unknown) => {
      assert.ok(error instanceof UnavailableSuiteError);
      assert.equal(error.suiteName, "performance");
      assert.equal(error.targetId, MACOS_TARGET.id);
      return true;
    },
  );
});

test("unknown suites throw a typed error listing canonical names", () => {
  assert.throws(
    () => resolveSuiteCandidates("native"),
    (error: unknown) => {
      assert.ok(error instanceof UnknownSuiteError);
      assert.equal(error.suiteName, "native");
      assert.deepEqual(error.knownSuiteNames, [
        "editor",
        "app",
        "renderer",
        "performance",
        "macos-shell",
        "future",
        "smoke",
        "full",
        "creation",
        "quarantine",
      ]);
      assert.match(error.message, /macos-shell/);
      assert.equal(
        (error.knownSuiteNames as readonly string[]).includes("native"),
        false,
      );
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
