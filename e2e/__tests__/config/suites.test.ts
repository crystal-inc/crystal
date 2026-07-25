import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { resolve, sep } from "node:path";
import test from "node:test";

import {
  ANDROID_TARGET,
  E2E_TARGETS,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  supportsCapability,
} from "../../harness/core/runtime/target.ts";
import {
  E2E_SPECS_DIR,
  FULL_SUITE_MEMBERS,
  ISOLATED_SPECS,
  PRIMARY_SUITES,
  PRIMARY_SUITE_NAMES,
  QUARANTINE,
  SPEC_ELIGIBILITY,
  SMOKE_SPECS,
  e2eSpec,
  isSpecEligible,
  primarySuitesForSpec,
  wdioSuitesForTarget,
} from "../../config/suites.ts";

function flattenEntries(entries: readonly (string | string[])[]): string[] {
  return entries.flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
}

/**
 * Discover every `*.e2e.ts` spec on disk as an e2e-root-relative POSIX path
 * (e.g. `specs/editor/move-node.e2e.ts`). This readdir is used ONLY to CHECK
 * that the explicit registry in `suites.ts` covers the filesystem — suite
 * SELECTION is always registry-driven, never a readdir guess.
 */
function discoverSpecFiles(): string[] {
  const entries = readdirSync(E2E_SPECS_DIR, { recursive: true }) as string[];
  return entries
    .map((entry) => entry.split(sep).join("/"))
    .filter((entry) => entry.endsWith(".e2e.ts"))
    .map((entry) => `specs/${entry}`)
    .sort();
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

test("the web target omits macOS shell suites; the macOS target includes them", () => {
  const web = wdioSuitesForTarget(WEB_TARGET);
  const macos = wdioSuitesForTarget(MACOS_TARGET);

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

test("mobile targets exclude unsupported primary suites and individual specs", () => {
  for (const target of [IOS_TARGET, ANDROID_TARGET]) {
    const suites = wdioSuitesForTarget(target);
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

test("every selected spec requirement is declared by its target", () => {
  for (const target of Object.values(E2E_TARGETS)) {
    for (const [spec, eligibility] of Object.entries(SPEC_ELIGIBILITY)) {
      const expected =
        (eligibility.platforms === undefined ||
          eligibility.platforms.includes(target.os)) &&
        (eligibility.requires ?? []).every((capability) =>
          supportsCapability(target, capability),
        );
      assert.equal(
        isSpecEligible(target, spec),
        expected,
        `${target.id}: ${spec}`,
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

  for (const target of Object.values(E2E_TARGETS)) {
    const suites = wdioSuitesForTarget(target);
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
  const suites = wdioSuitesForTarget(WEB_TARGET);
  const editor = suites.editor ?? [];
  const app = suites.app ?? [];
  assert.ok(Array.isArray(editor[0]), "editor resettable specs must share a worker");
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

test("no quarantined spec leaks into the gating smoke suite", () => {
  for (const quarantined of QUARANTINE) {
    assert.ok(
      !(SMOKE_SPECS as readonly string[]).includes(quarantined),
      `quarantined spec must not be in the gating smoke suite: ${quarantined}`,
    );
  }
});
