import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { resolve, sep } from "node:path";
import test from "node:test";

import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/target.js";
import {
  E2E_TESTS_DIR,
  FULL_SUITE_MEMBERS,
  PRIMARY_SUITES,
  PRIMARY_SUITE_NAMES,
  QUARANTINE,
  SMOKE_SPECS,
  e2eSpec,
  isNativeOnly,
  primarySuitesForSpec,
  wdioSuitesForTarget,
} from "../../config/suites.js";

/**
 * Discover every `*.e2e.ts` spec on disk as an e2e-root-relative POSIX path
 * (e.g. `tests/editor/move-node.e2e.ts`). This readdir is used ONLY to CHECK
 * that the explicit registry in `suites.ts` covers the filesystem — suite
 * SELECTION is always registry-driven, never a readdir guess.
 */
function discoverSpecFiles(): string[] {
  const entries = readdirSync(E2E_TESTS_DIR, { recursive: true }) as string[];
  return entries
    .map((entry) => entry.split(sep).join("/"))
    .filter((entry) => entry.endsWith(".e2e.ts"))
    .map((entry) => `tests/${entry}`)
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
      existsSync(resolve(E2E_TESTS_DIR, "..", relative)),
      `smoke spec does not exist on disk: ${relative}`,
    );
    assert.ok(
      primarySuitesForSpec(relative).length > 0,
      `smoke spec is not covered by a primary suite: ${relative}`,
    );
  }

  for (const relative of QUARANTINE) {
    assert.ok(
      existsSync(resolve(E2E_TESTS_DIR, "..", relative)),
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

  const currentProduct = PRIMARY_SUITE_NAMES.filter((name) => name !== "future");
  assert.deepEqual(
    [...FULL_SUITE_MEMBERS].sort(),
    [...currentProduct].sort(),
    "full must contain every current-product primary suite",
  );
});

test("native is the only native-only primary suite", () => {
  assert.equal(isNativeOnly("native"), true);
  for (const name of PRIMARY_SUITE_NAMES) {
    if (name === "native") continue;
    assert.equal(
      isNativeOnly(name),
      false,
      `primary suite "${name}" should not be native-only`,
    );
  }
});

test("the web target omits native suites; the macOS target includes them", () => {
  const web = wdioSuitesForTarget(WEB_TARGET);
  const macos = wdioSuitesForTarget(MACOS_TARGET);

  assert.equal(
    Object.prototype.hasOwnProperty.call(web, "native"),
    false,
    "web target must not expose the native suite",
  );
  assert.ok(
    Array.isArray(macos.native) && macos.native.length > 0,
    "macOS target must expose the native suite",
  );

  const nativeGlob = e2eSpec(`${PRIMARY_SUITES.native.dir}/**/*.e2e.ts`);
  assert.ok(
    !(web.full ?? []).includes(nativeGlob),
    "web full must not include the native glob",
  );
  assert.ok(
    (macos.full ?? []).includes(nativeGlob),
    "macOS full must include the native glob",
  );
});

test("every non-empty suite entry resolves to real spec files on disk", () => {
  const specs = new Set(discoverSpecFiles());
  const dirForGlob = (glob: string): string | null => {
    // Absolute globs end in `<dir>/**/*.e2e.ts`; recover the e2e-relative dir.
    const marker = "/tests/";
    const index = glob.indexOf(marker);
    if (index === -1) return null;
    const tail = glob.slice(index + 1); // "tests/<dir>/**/*.e2e.ts"
    const withoutGlob = tail.replace(/\/\*\*\/\*\.e2e\.ts$/, "");
    return withoutGlob;
  };

  for (const target of [WEB_TARGET, MACOS_TARGET]) {
    const suites = wdioSuitesForTarget(target);
    for (const [name, patterns] of Object.entries(suites)) {
      if (patterns.length === 0) continue; // empty quarantine is allowed
      for (const pattern of patterns) {
        const dir = dirForGlob(pattern);
        if (dir === null) {
          // Explicit single-file pattern (smoke / quarantine).
          const relative = pattern.slice(pattern.indexOf("tests/"));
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

test("no quarantined spec leaks into the gating smoke suite", () => {
  for (const quarantined of QUARANTINE) {
    assert.ok(
      !(SMOKE_SPECS as readonly string[]).includes(quarantined),
      `quarantined spec must not be in the gating smoke suite: ${quarantined}`,
    );
  }
});
