import assert from "node:assert/strict";
import test from "node:test";

import { config } from "../../config/targets/macosEmbedded.ts";
import { e2eSpec } from "../../config/suites.ts";
import { packagedMacosExecutablePath } from "../../harness/core/runtime/target.ts";

const ORDINARY_CREATION_SPEC = "specs/editor/creation/create-shapes.e2e.ts";
const DIAGNOSTIC_CREATION_SPECS = [
  "specs/editor/creation/create-shapes.macos-embedded.spike.e2e.ts",
  "specs/editor/creation/creation-setup.transport.e2e.ts",
] as const;

function flattenSpecEntries(
  entries: readonly (string | readonly string[])[],
): string[] {
  return entries.flatMap((entry) =>
    typeof entry === "string" ? [entry] : entry,
  );
}

function isNativeInputServiceImplementation(implementation: unknown): boolean {
  return (
    typeof implementation === "function" &&
    implementation.name === "GlazeNativeInputService"
  );
}

test("macOS embedded execution uses one retry-free session", () => {
  assert.equal(config.maxInstances, 1);
  assert.equal(config.connectionRetryCount, 0);
  assert.equal(config.waitforTimeout, 10_000);
  assert.deepEqual(config.mochaOpts, { timeout: 60_000, retries: 0 });
  assert.equal(config.specFileRetries, 0);
});

test("macOS embedded execution selects the ordinary creation spec without diagnostics", () => {
  const requiredDiagnosticExclusions = DIAGNOSTIC_CREATION_SPECS.map(
    (relative) => `!${e2eSpec(relative)}`,
  );
  const embeddedEditorSuite = flattenSpecEntries(config.suites?.editor ?? []);

  assert.deepEqual(
    {
      selectedSpecs: flattenSpecEntries(config.specs ?? []),
      diagnosticExclusions: requiredDiagnosticExclusions.filter((pattern) =>
        embeddedEditorSuite.includes(pattern),
      ),
    },
    {
      selectedSpecs: [e2eSpec(ORDINARY_CREATION_SPEC)],
      diagnosticExclusions: requiredDiagnosticExclusions,
    },
  );
});

test("macOS embedded execution composes Tauri with one local native-input worker service", () => {
  const services = config.services ?? [];
  const serviceImplementations = services.map((service) =>
    Array.isArray(service) ? service[0] : service,
  );

  assert.deepEqual(
    {
      total: services.length,
      tauri: serviceImplementations.filter(
        (implementation) => implementation === "tauri",
      ).length,
      nativeInput: serviceImplementations.filter(
        isNativeInputServiceImplementation,
      ).length,
      appium: serviceImplementations.filter(
        (implementation) => implementation === "appium",
      ).length,
    },
    {
      total: 2,
      tauri: 1,
      nativeInput: 1,
      appium: 0,
    },
  );
});

test("macOS embedded execution points Tauri at the packaged debug app", () => {
  assert.deepEqual(config.capabilities, [
    {
      browserName: "tauri",
      "tauri:options": {
        application: packagedMacosExecutablePath({ mode: "debug" }),
      },
    },
  ]);
});
