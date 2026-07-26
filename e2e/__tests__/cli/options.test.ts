import assert from "node:assert/strict";
import test from "node:test";

import {
  E2ECliError,
  e2eCliUsage,
  parseE2ECliOptions,
} from "../../cli/options.ts";

const WEB_USAGE =
  "pnpm e2e:web [-- --suite <name> | --spec <path>] [--grep <pattern>] [--no-build]";
const MACOS_USAGE =
  "pnpm e2e:macos [-- --suite <name> | --spec <path>] [--grep <pattern>] [--no-build] [--profile <embedded|mac2>]";

test("defaults to the full suite, a build, and automatic profile selection", () => {
  assert.deepEqual(parseE2ECliOptions("web", []), {
    target: "web",
    selection: { kind: "suite", name: "full" },
    build: true,
    profile: { mode: "auto" },
  });
});

test("ignores one leading pnpm forwarding separator", () => {
  assert.deepEqual(parseE2ECliOptions("web", ["--"]), {
    target: "web",
    selection: { kind: "suite", name: "full" },
    build: true,
    profile: { mode: "auto" },
  });
});

test("selects a canonical suite", () => {
  assert.deepEqual(parseE2ECliOptions("web", ["--suite", "creation"]), {
    target: "web",
    selection: { kind: "suite", name: "creation" },
    build: true,
    profile: { mode: "auto" },
  });
});

test("selects a lexically safe spec path without requiring filesystem access", () => {
  assert.deepEqual(
    parseE2ECliOptions("web", [
      "--spec",
      "specs/editor/not-created-yet.e2e.ts",
    ]),
    {
      target: "web",
      selection: {
        kind: "spec",
        path: "specs/editor/not-created-yet.e2e.ts",
      },
      build: true,
      profile: { mode: "auto" },
    },
  );
});

test("accepts grep with default, suite, and spec selections", () => {
  assert.equal(
    parseE2ECliOptions("web", ["--grep", "creates a rectangle"]).grep,
    "creates a rectangle",
  );
  assert.deepEqual(
    parseE2ECliOptions("web", ["--suite", "creation", "--grep", "ellipse"])
      .selection,
    { kind: "suite", name: "creation" },
  );
  assert.deepEqual(
    parseE2ECliOptions("web", [
      "--spec",
      "specs/editor/selection.e2e.ts",
      "--grep",
      "keyboard",
    ]),
    {
      target: "web",
      selection: {
        kind: "spec",
        path: "specs/editor/selection.e2e.ts",
      },
      grep: "keyboard",
      build: true,
      profile: { mode: "auto" },
    },
  );
});

test("--no-build disables the build", () => {
  assert.equal(parseE2ECliOptions("web", ["--no-build"]).build, false);
});

test("maps macOS profile names to canonical automation profile IDs", () => {
  assert.deepEqual(parseE2ECliOptions("macos", ["--profile", "embedded"]), {
    target: "macos",
    selection: { kind: "suite", name: "full" },
    build: true,
    profile: { mode: "forced", id: "macos-embedded" },
  });
  assert.deepEqual(parseE2ECliOptions("macos", ["--profile", "mac2"]), {
    target: "macos",
    selection: { kind: "suite", name: "full" },
    build: true,
    profile: { mode: "forced", id: "macos-mac2" },
  });
});

test("publishes the exact target-specific command shapes", () => {
  assert.equal(e2eCliUsage("web"), WEB_USAGE);
  assert.equal(e2eCliUsage("macos"), MACOS_USAGE);
  assert.doesNotMatch(WEB_USAGE, /glaze-profile-scope/);
  assert.doesNotMatch(MACOS_USAGE, /glaze-profile-scope/);
});

function assertCliError(
  target: "web" | "macos",
  argv: readonly string[],
  detail: RegExp,
): void {
  assert.throws(
    () => parseE2ECliOptions(target, argv),
    (error: unknown) => {
      assert.ok(error instanceof E2ECliError);
      assert.equal(error.target, target);
      assert.equal(error.usage, target === "web" ? WEB_USAGE : MACOS_USAGE);
      assert.match(error.message, detail);
      assert.match(
        error.message,
        new RegExp(error.usage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      );
      return true;
    },
  );
}

test("web rejects profile selection", () => {
  assertCliError("web", ["--profile", "embedded"], /--profile.*macOS/i);
});

test("suite and spec selections conflict in either order", () => {
  assertCliError(
    "web",
    ["--suite", "creation", "--spec", "specs/editor/selection.e2e.ts"],
    /--suite.*--spec.*cannot be combined/i,
  );
  assertCliError(
    "web",
    ["--spec", "specs/editor/selection.e2e.ts", "--suite", "creation"],
    /--suite.*--spec.*cannot be combined/i,
  );
});

test("rejects every repeated single-use option", () => {
  const cases: readonly (readonly [readonly string[], RegExp])[] = [
    [["--suite", "full", "--suite", "smoke"], /--suite.*only once/i],
    [
      [
        "--spec",
        "specs/editor/selection.e2e.ts",
        "--spec",
        "specs/app/input-smoke.e2e.ts",
      ],
      /--spec.*only once/i,
    ],
    [["--grep", "first", "--grep", "second"], /--grep.*only once/i],
    [["--no-build", "--no-build"], /--no-build.*only once/i],
    [["--profile", "embedded", "--profile", "mac2"], /--profile.*only once/i],
  ];

  for (const [argv, detail] of cases) {
    assertCliError(argv.includes("--profile") ? "macos" : "web", argv, detail);
  }
});

test("rejects options whose separate values are missing", () => {
  const cases: readonly (readonly [readonly string[], RegExp])[] = [
    [["--suite"], /--suite.*requires.*value/i],
    [["--suite", "--grep", "x"], /--suite.*requires.*value/i],
    [["--spec"], /--spec.*requires.*value/i],
    [["--grep"], /--grep.*requires.*value/i],
    [["--profile"], /--profile.*requires.*value/i],
  ];

  for (const [argv, detail] of cases) {
    assertCliError(argv.includes("--profile") ? "macos" : "web", argv, detail);
  }
});

test("rejects an empty or whitespace-only grep pattern", () => {
  assertCliError("web", ["--grep", ""], /--grep.*blank/i);
  assertCliError("web", ["--grep", " \t "], /--grep.*blank/i);
});

test("rejects unknown flags, including joined forms and internal flags", () => {
  for (const flag of [
    "--wat",
    "--suite=full",
    "--spec=specs/editor/selection.e2e.ts",
    "--grep=keyboard",
    "--profile=mac2",
    "--glaze-profile-scope",
  ]) {
    assertCliError("web", [flag], /unknown option/i);
  }
});

test("rejects unsafe explicit spec paths", () => {
  for (const path of [
    "/tmp/specs/editor/selection.e2e.ts",
    "../specs/editor/selection.e2e.ts",
    "specs/../package.json",
    "specs/editor/../../package.json",
    "specs\\editor\\selection.e2e.ts",
    "specs//editor/selection.e2e.ts",
    "specs/./editor/selection.e2e.ts",
    "specs/editor/\0selection.e2e.ts",
  ]) {
    assertCliError("web", ["--spec", path], /unsafe|must be under/i);
  }
});

test("rejects unknown suites and legacy aliases", () => {
  for (const suite of ["typo", "native"]) {
    assertCliError("web", ["--suite", suite], /unknown.*suite/i);
  }
});

test("rejects invalid and legacy profile values", () => {
  for (const profile of ["automatic", "native", "macos-embedded"]) {
    assertCliError(
      "macos",
      ["--profile", profile],
      /unknown.*profile.*embedded.*mac2/i,
    );
  }
});

test("allows a separator only once and only in the leading position", () => {
  assertCliError("web", ["--", "--"], /separator.*only once|leading/i);
  assertCliError("web", ["--suite", "full", "--"], /separator.*leading/i);
});

test("rejects positional arguments instead of silently ignoring them", () => {
  assertCliError("web", ["full"], /unexpected positional/i);
  assertCliError(
    "web",
    ["--suite", "full", "trailing"],
    /unexpected positional/i,
  );
});
