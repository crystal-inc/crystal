import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import { supportsAutomationCapability } from "../../harness/core/runtime/adapters.ts";
import {
  ANDROID_TARGET,
  E2E_TARGETS,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  supportsCapability,
  type E2ETarget,
} from "../../harness/core/runtime/target.ts";
import {
  ANDROID_APPIUM_PROFILE,
  IOS_APPIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
  type AutomationProfile,
} from "../../harness/core/runtime/automationProfile.ts";
import {
  COMPOSED_SUITE_NAMES,
  FULL_SUITE_MEMBERS,
  ISOLATED_SPECS,
  PRIMARY_SUITES,
  PRIMARY_SUITE_NAMES,
  QUARANTINE,
  SPEC_ELIGIBILITY,
  SMOKE_SPECS,
  e2eSpec,
  isSpecProfileEligible,
  isSpecTargetEligible,
  primarySuitesForSpec,
  requirementsForSpec,
  wdioSuitesForTarget,
} from "../../config/suites.ts";
import { E2E_SPECS_DIR, discoverSpecs } from "../../config/specCatalog.ts";
import { buildPrimarySuitePatterns } from "../../config/suitePatterns.ts";

function flattenEntries(entries: readonly (string | string[])[]): string[] {
  return entries.flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
}

function discoverSpecFiles(): string[] {
  return [...discoverSpecs()];
}

function discoverVisualConsumerSpecs(): string[] {
  const visualProfileImport =
    /import\s*{[^}]*\bapplyVisualProfile\b(?:\s+as\s+\w+)?[^}]*}\s*from\s*["'][^"']*\/harness\/editor\/visual\/profile\.ts["']/s;
  const matchVisualCall = /\.matchVisual\s*\(/;

  return discoverSpecFiles().filter((spec) => {
    const source = readFileSync(resolve(E2E_SPECS_DIR, "..", spec), "utf8");
    return visualProfileImport.test(source) || matchVisualCall.test(source);
  });
}

test("every spec file belongs to at least one primary suite (no orphan)", () => {
  const specs = discoverSpecFiles();
  assert.ok(specs.length > 0, "expected to discover at least one e2e spec");

  const orphans = specs.filter(
    (spec) => primarySuitesForSpec(spec).length === 0,
  );
  assert.deepEqual(
    orphans,
    [],
    `these specs are not a member of any primary suite: ${orphans.join(", ")}`,
  );
});

test("every primary suite maps to real files on disk (no phantom)", () => {
  const specs = new Set(discoverSpecFiles());

  for (const name of PRIMARY_SUITE_NAMES) {
    const dir = PRIMARY_SUITES[name].dir;
    const members = [...specs].filter(
      (spec) => spec === dir || spec.startsWith(`${dir}/`),
    );
    assert.ok(
      members.length > 0,
      `primary suite "${name}" (${dir}) matches no spec file on disk`,
    );
  }
});

test("the registry exactly covers the filesystem (registry ≡ disk, both directions)", () => {
  const specs = discoverSpecFiles();

  // Union of the primary-suite memberships must equal the discovered set.
  const covered = new Set<string>();
  for (const spec of specs) {
    for (const _name of primarySuitesForSpec(spec)) {
      covered.add(spec);
    }
  }
  assert.deepEqual([...covered].sort(), specs, "registry misses some specs");

  // And no primary suite membership resolves to a file that does not exist.
  for (const spec of specs) {
    for (const name of primarySuitesForSpec(spec)) {
      assert.ok(
        PRIMARY_SUITE_NAMES.includes(name),
        `membership returned an unknown suite: ${name}`,
      );
    }
  }
});

test("composed suite files (smoke + quarantine) resolve to real files (no phantom)", () => {
  for (const relative of SMOKE_SPECS) {
    assert.ok(
      existsSync(resolve(E2E_SPECS_DIR, "..", relative)),
      `smoke spec does not exist on disk: ${relative}`,
    );
    assert.ok(
      primarySuitesForSpec(relative).length > 0,
      `smoke spec is not covered by a primary suite: ${relative}`,
    );
  }

  for (const relative of QUARANTINE) {
    assert.ok(
      existsSync(resolve(E2E_SPECS_DIR, "..", relative)),
      `quarantined spec does not exist on disk: ${relative}`,
    );
    assert.ok(
      primarySuitesForSpec(relative).length > 0,
      `quarantined spec is not covered by a primary suite: ${relative}`,
    );
  }
});

test("the full suite is every current-product primary, excluding future", () => {
  assert.ok(
    !(FULL_SUITE_MEMBERS as readonly string[]).includes("future"),
    "full must exclude the expected-red future suite",
  );

  const currentProduct = PRIMARY_SUITE_NAMES.filter(
    (name) => name !== "future",
  );
  assert.deepEqual(
    [...FULL_SUITE_MEMBERS].sort(),
    [...currentProduct].sort(),
    "full must contain every current-product primary suite",
  );
});

test("macos-shell declares its platform and capability explicitly", () => {
  assert.deepEqual(PRIMARY_SUITES["macos-shell"].platforms, ["macos"]);
  assert.deepEqual(PRIMARY_SUITES["macos-shell"].requires, ["macosShell"]);
});

test("ordinary shape creation remains part of the editor suite", () => {
  assert.deepEqual(
    primarySuitesForSpec("specs/editor/creation/create-shapes.e2e.ts"),
    ["editor"],
  );
});

test("creation is a canonical composed suite that overlaps editor", () => {
  assert.deepEqual(COMPOSED_SUITE_NAMES, [
    "smoke",
    "full",
    "creation",
    "quarantine",
  ]);

  const suites = wdioSuitesForTarget(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  assert.deepEqual(suites.creation, [
    [
      e2eSpec("specs/editor/creation/**/*.e2e.ts"),
      `!${e2eSpec("specs/editor/creation/native-pointer.delivery.gate.e2e.ts")}`,
      `!${e2eSpec("specs/editor/creation/native-pointer.gate.e2e.ts")}`,
    ],
  ]);
});

test("the web target omits macOS shell suites; the macOS target includes them", () => {
  const web = wdioSuitesForTarget(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const macos = wdioSuitesForTarget(MACOS_TARGET, MACOS_MAC2_PROFILE);

  assert.equal(
    Object.prototype.hasOwnProperty.call(web, "macos-shell"),
    false,
    "web target must not expose the macOS shell suite",
  );
  assert.ok(
    Array.isArray(macos["macos-shell"]) && macos["macos-shell"].length > 0,
    "macOS target must expose the macOS shell suite",
  );

  const shellGlob = e2eSpec(`${PRIMARY_SUITES["macos-shell"].dir}/**/*.e2e.ts`);
  assert.ok(
    !flattenEntries(web.full ?? []).includes(shellGlob),
    "web full must not include the macOS shell glob",
  );
  assert.ok(
    flattenEntries(macos.full ?? []).includes(shellGlob),
    "macOS full must include the macOS shell glob",
  );
});

test("macOS shell suites are Mac2-only and excluded from embedded automation", () => {
  const mac2 = wdioSuitesForTarget(MACOS_TARGET, MACOS_MAC2_PROFILE);
  const embedded = wdioSuitesForTarget(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);
  const shellGlob = e2eSpec(`${PRIMARY_SUITES["macos-shell"].dir}/**/*.e2e.ts`);

  assert.ok(Array.isArray(mac2["macos-shell"]));
  assert.equal(embedded["macos-shell"], undefined);
  assert.ok(!flattenEntries(embedded.full ?? []).includes(shellGlob));
});

test("mobile targets exclude unsupported primary suites and individual specs", () => {
  for (const [target, profile] of [
    [IOS_TARGET, IOS_APPIUM_PROFILE],
    [ANDROID_TARGET, ANDROID_APPIUM_PROFILE],
  ] as const) {
    const suites = wdioSuitesForTarget(target, profile);
    assert.equal(suites.performance, undefined);
    assert.equal(suites.renderer, undefined);
    assert.equal(suites["macos-shell"], undefined);
    assert.ok(
      flattenEntries(suites.editor ?? []).includes(
        `!${e2eSpec("specs/editor/viewport.e2e.ts")}`,
      ),
    );
    assert.ok(
      flattenEntries(suites.app ?? []).includes(
        `!${e2eSpec("specs/app/import-export.e2e.ts")}`,
      ),
    );
    assert.ok(
      flattenEntries(suites.app ?? []).includes(
        `!${e2eSpec("specs/app/keyboard-clipboard.e2e.ts")}`,
      ),
    );
  }
});

test("every selected spec requirement is declared by its product and automation profile", () => {
  const profileByTarget: Record<E2ETarget["id"], AutomationProfile> = {
    [WEB_TARGET.id]: WEB_CHROMIUM_PROFILE,
    [MACOS_TARGET.id]: MACOS_MAC2_PROFILE,
    [IOS_TARGET.id]: IOS_APPIUM_PROFILE,
    [ANDROID_TARGET.id]: ANDROID_APPIUM_PROFILE,
  };
  for (const target of Object.values(E2E_TARGETS)) {
    const profile = profileByTarget[target.id];
    if (profile === undefined) {
      throw new Error(`Missing test automation profile for ${target.id}`);
    }
    for (const [spec, eligibility] of Object.entries(SPEC_ELIGIBILITY)) {
      const expected =
        (eligibility.platforms === undefined ||
          eligibility.platforms.includes(target.os)) &&
        (eligibility.requires ?? []).every((capability) =>
          supportsCapability(target, capability),
        );
      assert.equal(
        isSpecTargetEligible(target, spec),
        expected,
        `${target.id} target: ${spec}`,
      );
      const profileExpected =
        expected &&
        (eligibility.automationProfiles === undefined ||
          eligibility.automationProfiles.includes(profile.id)) &&
        requirementsForSpec(spec).every((capability) =>
          supportsAutomationCapability(target, profile, capability),
        );
      assert.equal(
        isSpecProfileEligible(target, profile, spec),
        profileExpected,
        `${profile.id} profile: ${spec}`,
      );
    }
  }
});

test("platform-specific scenarios never duplicate a shared semantic spec", () => {
  const specs = new Set(discoverSpecFiles());
  const suffix = /\.(web|macos|ios|android|windows)\.e2e\.ts$/;
  for (const spec of specs) {
    if (!suffix.test(spec)) continue;
    const sharedPath = spec.replace(suffix, ".e2e.ts");
    assert.equal(
      specs.has(sharedPath),
      false,
      `platform-specific spec duplicates shared scenario: ${spec} and ${sharedPath}`,
    );
  }
});

test("every non-empty suite entry resolves to real spec files on disk", () => {
  const specs = new Set(discoverSpecFiles());
  const dirForGlob = (glob: string): string | null => {
    // Absolute globs end in `<dir>/**/*.e2e.ts`; recover the e2e-relative dir.
    const marker = "/specs/";
    const index = glob.indexOf(marker);
    if (index === -1) return null;
    const tail = glob.slice(index + 1); // "specs/<dir>/**/*.e2e.ts"
    const withoutGlob = tail.replace(/\/\*\*\/\*\.e2e\.ts$/, "");
    return withoutGlob;
  };

  const executions = [
    [WEB_TARGET, WEB_CHROMIUM_PROFILE],
    [MACOS_TARGET, MACOS_MAC2_PROFILE],
    [IOS_TARGET, IOS_APPIUM_PROFILE],
    [ANDROID_TARGET, ANDROID_APPIUM_PROFILE],
  ] as const;
  for (const [target, profile] of executions) {
    const suites = wdioSuitesForTarget(target, profile);
    for (const [name, patterns] of Object.entries(suites)) {
      if (patterns.length === 0) continue; // empty quarantine is allowed
      for (const pattern of flattenEntries(patterns)) {
        const dir = dirForGlob(pattern);
        if (dir === null) {
          // Explicit single-file pattern (smoke / quarantine).
          const relative = pattern.slice(pattern.indexOf("specs/"));
          assert.ok(
            specs.has(relative),
            `suite "${name}" references a missing file: ${relative}`,
          );
          continue;
        }
        const members = [...specs].filter(
          (spec) => spec === dir || spec.startsWith(`${dir}/`),
        );
        assert.ok(
          members.length > 0,
          `suite "${name}" glob matches no files: ${pattern}`,
        );
      }
    }
  }
});

test("resettable specs share nested WDIO groups while lifecycle mutations stay isolated", () => {
  const suites = wdioSuitesForTarget(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const editor = suites.editor ?? [];
  const app = suites.app ?? [];
  assert.ok(
    Array.isArray(editor[0]),
    "editor resettable specs must share a worker",
  );
  assert.ok(Array.isArray(app[0]), "app resettable specs must share a worker");

  for (const relative of ISOLATED_SPECS) {
    const primary = primarySuitesForSpec(relative)[0];
    assert.ok(primary === "editor" || primary === "app");
    const entries = suites[primary] ?? [];
    const absolute = e2eSpec(relative);
    assert.ok(
      entries.some((entry) => entry === absolute),
      `${relative} must be a standalone WDIO entry`,
    );
    assert.ok(
      !(entries[0] as string[]).includes(absolute),
      `${relative} must not run in the shared worker`,
    );
  }
});

test("suite exclusions prevent isolated specs from being re-added standalone", () => {
  const quarantined = "specs/editor/persistence.e2e.ts";
  assert.ok((ISOLATED_SPECS as readonly string[]).includes(quarantined));

  const suiteGlob = e2eSpec("specs/editor/**/*.e2e.ts");
  assert.deepEqual(
    buildPrimarySuitePatterns({
      suiteGlob,
      execution: "resettable",
      excludedSpecs: new Set([quarantined]),
      isolatedSpecs: [quarantined],
      resolveSpec: e2eSpec,
    }),
    [[suiteGlob, `!${e2eSpec(quarantined)}`]],
  );
});

test("embedded macOS excludes suites and specs whose adapter-backed capabilities are unavailable", () => {
  const suites = wdioSuitesForTarget(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

  assert.equal(suites.renderer, undefined);
  assert.ok(
    flattenEntries(suites.app ?? []).includes(
      `!${e2eSpec("specs/app/import-export.e2e.ts")}`,
    ),
  );
  assert.ok(
    !flattenEntries(suites.full ?? []).includes(
      e2eSpec(`${PRIMARY_SUITES.renderer.dir}/**/*.e2e.ts`),
    ),
  );
});

test("every visual API consumer declares visualComparison through its suite or spec eligibility", () => {
  const consumers = discoverVisualConsumerSpecs();
  assert.ok(consumers.length > 0, "expected visual spec consumers");

  for (const spec of consumers) {
    const primary = primarySuitesForSpec(spec)[0];
    assert.notEqual(primary, undefined, `${spec} has no primary suite`);
    if (primary === undefined) continue;
    const requirements = requirementsForSpec(spec);
    assert.ok(
      requirements.includes("visualComparison"),
      `${spec} consumes visual APIs without declaring visualComparison`,
    );
  }
});

test("embedded macOS excludes every editor visual consumer from editor, full, and smoke", () => {
  const suites = wdioSuitesForTarget(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);
  const editorConsumers = discoverVisualConsumerSpecs().filter(
    (spec) => primarySuitesForSpec(spec)[0] === "editor",
  );
  const editor = flattenEntries(suites.editor ?? []);
  const full = flattenEntries(suites.full ?? []);
  const smoke = flattenEntries(suites.smoke ?? []);

  for (const spec of editorConsumers) {
    const absolute = e2eSpec(spec);
    assert.ok(editor.includes(`!${absolute}`), `${spec} leaks into editor`);
    assert.ok(full.includes(`!${absolute}`), `${spec} leaks into full`);
    assert.ok(!smoke.includes(absolute), `${spec} leaks into smoke`);
  }
});

test("no quarantined spec leaks into the gating smoke suite", () => {
  for (const quarantined of QUARANTINE) {
    assert.ok(
      !(SMOKE_SPECS as readonly string[]).includes(quarantined),
      `quarantined spec must not be in the gating smoke suite: ${quarantined}`,
    );
  }
});
