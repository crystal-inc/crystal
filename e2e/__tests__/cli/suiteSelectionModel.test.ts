import assert from "node:assert/strict";
import test from "node:test";

import {
  createSuiteSelectionState,
  suiteSelectionEntries,
  toggleSuiteSelection,
} from "../../cli/suiteSelectionModel.ts";

function suite(
  state: ReturnType<typeof createSuiteSelectionState>,
  name: string,
) {
  const entry = suiteSelectionEntries(state).find(
    (candidate) => candidate.kind === "suite" && candidate.name === name,
  );
  assert.ok(entry?.kind === "suite");
  return entry;
}

test("selecting a parent checks and locks every available descendant", () => {
  const selected = toggleSuiteSelection(createSuiteSelectionState(), "editor");

  assert.deepEqual(selected.direct, ["editor"]);
  assert.deepEqual(suite(selected, "editor"), {
    kind: "suite",
    name: "editor",
    depth: 2,
    direct: true,
    selected: true,
    locked: false,
    disabled: false,
  });
  assert.deepEqual(suite(selected, "creation"), {
    kind: "suite",
    name: "creation",
    depth: 3,
    direct: false,
    selected: true,
    locked: true,
    disabled: false,
  });
});

test("a directly selected child returns after its parent is removed", () => {
  const child = toggleSuiteSelection(createSuiteSelectionState(), "creation");
  const withParent = toggleSuiteSelection(child, "editor");
  const restored = toggleSuiteSelection(withParent, "editor");

  assert.deepEqual(withParent.direct, ["editor", "creation"]);
  assert.equal(suite(withParent, "creation").locked, true);
  assert.deepEqual(restored.direct, ["creation"]);
  assert.deepEqual(suite(restored, "creation"), {
    kind: "suite",
    name: "creation",
    depth: 3,
    direct: true,
    selected: true,
    locked: false,
    disabled: false,
  });
});

test("covered and unavailable descendants cannot be toggled", () => {
  const covered = toggleSuiteSelection(createSuiteSelectionState(), "editor");
  assert.equal(
    toggleSuiteSelection(covered, "creation"),
    covered,
    "covered child",
  );

  const unavailable = createSuiteSelectionState({
    unavailable: ["creation"],
  });
  assert.equal(
    toggleSuiteSelection(unavailable, "creation"),
    unavailable,
    "unavailable child",
  );
  assert.deepEqual(suite(unavailable, "creation"), {
    kind: "suite",
    name: "creation",
    depth: 3,
    direct: false,
    selected: false,
    locked: true,
    disabled: true,
  });
});

test("groups preserve tree order but are never selectable", () => {
  const state = createSuiteSelectionState();
  const entries = suiteSelectionEntries(state);

  assert.deepEqual(entries[0], {
    kind: "group",
    label: "Current product",
    depth: 0,
  });
  assert.deepEqual(entries.at(-3), {
    kind: "group",
    label: "Other",
    depth: 0,
  });
});
