import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { E2E_SPECS_DIR, discoverSpecs } from "../../config/specCatalog.ts";
import {
  automationProfilesForSpec,
  isSpecProfileEligible,
  isSpecTargetEligible,
  requirementsForSpec,
} from "../../config/suites.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../harness/core/runtime/target.ts";

test("target eligibility is independent of the automation profile", () => {
  assert.equal(
    isSpecTargetEligible(
      MACOS_TARGET,
      "specs/performance/accessibility-scale.e2e.ts",
    ),
    false,
  );
  assert.equal(
    isSpecTargetEligible(
      MACOS_TARGET,
      "specs/editor/creation/create-shapes.e2e.ts",
    ),
    true,
  );
});

test("native pointer gates declare their automation profile explicitly", () => {
  const spec = "specs/editor/creation/native-pointer.gate.e2e.ts";
  assert.deepEqual(
    automationProfilesForSpec(
      "specs/editor/creation/native-pointer.gate.e2e.ts",
    ),
    ["macos-embedded"],
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
    false,
  );
});

test("requirementsForSpec combines primary and spec eligibility metadata", () => {
  assert.deepEqual(
    requirementsForSpec("specs/performance/accessibility-scale.e2e.ts"),
    ["webPageExecution"],
  );
  assert.deepEqual(requirementsForSpec("specs/editor/selection.e2e.ts"), [
    "keyboard",
    "visualComparison",
  ]);
});

test("discoverSpecs recursively discovers normalized specs paths under E2E_SPECS_DIR", () => {
  const editorSpecs = discoverSpecs(join(E2E_SPECS_DIR, "editor"));

  assert.ok(editorSpecs.includes("specs/editor/creation/create-shapes.e2e.ts"));
  assert.ok(editorSpecs.includes("specs/editor/selection.e2e.ts"));
  assert.ok(editorSpecs.every((spec) => spec.startsWith("specs/editor/")));
  assert.deepEqual(editorSpecs, [...editorSpecs].sort());
});

test("discoverSpecs rejects roots outside E2E_SPECS_DIR", () => {
  assert.throws(
    () => discoverSpecs(resolve(E2E_SPECS_DIR, "..")),
    /outside the E2E specs directory/,
  );
});

test("discoverSpecs does not hide a missing supplied root", () => {
  const missingRoot = mkdtempSync(
    join(E2E_SPECS_DIR, "editor", ".spec-catalog-"),
  );
  rmSync(missingRoot, { recursive: true });

  assert.throws(
    () => discoverSpecs(missingRoot),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT",
  );
});

test("discoverSpecs does not follow directory or file symlinks outside E2E_SPECS_DIR", () => {
  const externalRoot = mkdtempSync(
    join(tmpdir(), "glaze-spec-catalog-outside-"),
  );
  let fixtureRoot: string | undefined;

  try {
    fixtureRoot = mkdtempSync(join(E2E_SPECS_DIR, "editor", ".spec-catalog-"));
    const externalSpec = join(externalRoot, "escape.e2e.ts");
    writeFileSync(externalSpec, "");
    symlinkSync(externalRoot, join(fixtureRoot, "external-directory"), "dir");
    symlinkSync(
      externalSpec,
      join(fixtureRoot, "external-file.e2e.ts"),
      "file",
    );

    assert.deepEqual(discoverSpecs(fixtureRoot), []);
  } finally {
    if (fixtureRoot !== undefined) {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
    rmSync(externalRoot, { force: true, recursive: true });
  }
});

test("discoverSpecs returns files, not directories named *.e2e.ts", () => {
  const fixtureRoot = mkdtempSync(
    join(E2E_SPECS_DIR, "editor", ".spec-catalog-"),
  );

  try {
    mkdirSync(join(fixtureRoot, "folder.e2e.ts"));

    assert.deepEqual(discoverSpecs(fixtureRoot), []);
  } finally {
    rmSync(fixtureRoot, { force: true, recursive: true });
  }
});
