import assert from "node:assert/strict";
import test from "node:test";

import { parseProfileScope } from "../../config/profileScope.ts";

test("profile scope defaults low-level WDIO runs to eligible", () => {
  assert.equal(parseProfileScope(["node", "wdio"]), "eligible");
});

test("profile scope accepts one exact internal owned value without mutating argv", () => {
  const argv = [
    "node",
    "wdio",
    "--glaze-profile-scope",
    "owned",
    "--suite",
    "creation",
  ];

  assert.equal(parseProfileScope(argv), "owned");
  assert.deepEqual(argv, [
    "node",
    "wdio",
    "--glaze-profile-scope",
    "owned",
    "--suite",
    "creation",
  ]);
});

test("profile scope accepts one exact internal eligible value", () => {
  assert.equal(
    parseProfileScope(["node", "wdio", "--glaze-profile-scope", "eligible"]),
    "eligible",
  );
});

test("profile scope rejects a missing internal value", () => {
  for (const argv of [
    ["node", "wdio", "--glaze-profile-scope"],
    ["node", "wdio", "--glaze-profile-scope", "--suite", "creation"],
  ]) {
    assert.throws(
      () => parseProfileScope(argv),
      /--glaze-profile-scope requires exactly one value/,
    );
  }
});

test("profile scope rejects unknown internal values", () => {
  assert.throws(
    () =>
      parseProfileScope(["node", "wdio", "--glaze-profile-scope", "automatic"]),
    /Unknown --glaze-profile-scope value "automatic".*owned.*eligible/,
  );
});

test("profile scope rejects duplicate occurrences", () => {
  assert.throws(
    () =>
      parseProfileScope([
        "node",
        "wdio",
        "--glaze-profile-scope",
        "owned",
        "--glaze-profile-scope",
        "eligible",
      ]),
    /--glaze-profile-scope may be provided only once/,
  );
});

test("profile scope rejects every joined-form occurrence without mutating argv", () => {
  const cases = [
    ["node", "wdio", "--glaze-profile-scope=owned"],
    [
      "node",
      "wdio",
      "--glaze-profile-scope",
      "owned",
      "--glaze-profile-scope=eligible",
    ],
    [
      "node",
      "wdio",
      "--glaze-profile-scope=eligible",
      "--glaze-profile-scope",
      "owned",
    ],
    [
      "node",
      "wdio",
      "--glaze-profile-scope=owned",
      "--glaze-profile-scope=eligible",
    ],
  ] as const;

  for (const argv of cases) {
    const original = [...argv];
    assert.throws(
      () => parseProfileScope(argv),
      /--glaze-profile-scope requires exactly one separate value/,
    );
    assert.deepEqual(argv, original);
  }
});
