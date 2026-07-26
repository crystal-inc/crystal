import assert from "node:assert/strict";
import test from "node:test";

import {
  filterWdioSuiteSelection,
  parseExplicitWdioSpecSelection,
} from "../../config/wdioSelection.ts";

test("explicit WDIO spec selection is absent without an exact spec flag", () => {
  assert.equal(
    parseExplicitWdioSpecSelection(["node", "wdio", "--suite", "creation"]),
    undefined,
  );
});

test("explicit WDIO spec selection accepts one exact two-token value without mutating argv", () => {
  const argv = [
    "node",
    "wdio",
    "--spec",
    "specs/editor/creation/create-shapes.e2e.ts",
    "--glaze-profile-scope",
    "owned",
  ];

  assert.equal(
    parseExplicitWdioSpecSelection(argv),
    "specs/editor/creation/create-shapes.e2e.ts",
  );
  assert.deepEqual(argv, [
    "node",
    "wdio",
    "--spec",
    "specs/editor/creation/create-shapes.e2e.ts",
    "--glaze-profile-scope",
    "owned",
  ]);
});

test("explicit WDIO spec selection preserves one value followed by another option and its value", () => {
  assert.equal(
    parseExplicitWdioSpecSelection([
      "node",
      "wdio",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
      "--repeat",
      "2",
    ]),
    "specs/editor/creation/create-shapes.e2e.ts",
  );
});

test("explicit WDIO spec selection rejects every exact or joined suite conflict without mutating argv", () => {
  const conflicts = [
    [
      "node",
      "wdio",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
      "--suite",
      "creation",
    ],
    [
      "node",
      "wdio",
      "--suite",
      "creation",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
    ],
    [
      "node",
      "wdio",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
      "--suite=creation",
    ],
    [
      "node",
      "wdio",
      "--suite=creation",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
    ],
  ] as const;

  for (const argv of conflicts) {
    const original = [...argv];
    assert.throws(
      () => parseExplicitWdioSpecSelection(argv),
      /WDIO --spec cannot be combined with WDIO --suite/,
    );
    assert.deepEqual(argv, original);
  }
});

test("explicit WDIO spec selection rejects joined, duplicate, missing, and multiple values", () => {
  const invalidArgv = [
    ["node", "wdio", "--spec=specs/editor/creation/create-shapes.e2e.ts"],
    [
      "node",
      "wdio",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
      "--spec=specs/editor/creation/create-shapes.e2e.ts",
    ],
    [
      "node",
      "wdio",
      "--spec=specs/editor/creation/create-shapes.e2e.ts",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
    ],
    [
      "node",
      "wdio",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
    ],
    ["node", "wdio", "--spec"],
    ["node", "wdio", "--spec", "--suite", "creation"],
    [
      "node",
      "wdio",
      "--spec",
      "specs/editor/creation/create-shapes.e2e.ts",
      "specs/editor/handles.e2e.ts",
    ],
  ] as const;

  for (const argv of invalidArgv) {
    const original = [...argv];
    assert.throws(
      () => parseExplicitWdioSpecSelection(argv),
      /WDIO --spec|--spec requires/,
    );
    assert.deepEqual(argv, original);
  }
});

test("ordinary and gating suite selections remove quarantined concrete specs non-vacuously", () => {
  const quarantined = "specs/editor/quarantined.e2e.ts";
  const ordinary = "specs/editor/ordinary.e2e.ts";

  for (const name of ["editor", "smoke", "full"] as const) {
    assert.deepEqual(
      filterWdioSuiteSelection(name, [quarantined, ordinary], [quarantined]),
      [ordinary],
    );
  }
});

test("the quarantine suite retains its quarantined concrete specs", () => {
  const quarantined = "specs/editor/quarantined.e2e.ts";
  const ordinary = "specs/editor/ordinary.e2e.ts";

  assert.deepEqual(
    filterWdioSuiteSelection(
      "quarantine",
      [quarantined, ordinary],
      [quarantined],
    ),
    [quarantined],
  );
});
