import assert from "node:assert/strict";
import test from "node:test";

import {
  SUITE_TREE,
  flattenSuiteTree,
  suiteParentChildEdges,
} from "../../cli/suiteTree.ts";
import {
  SUITE_NAMES,
  UnavailableSuiteError,
  resolveSpecSelection,
  type SuiteName,
} from "../../config/suites.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from "../../harness/core/runtime/target.ts";

test("the recursive tree contains every public suite exactly once", () => {
  const names = flattenSuiteTree(SUITE_TREE)
    .filter((entry) => entry.kind === "suite")
    .map((entry) => entry.name);

  assert.equal(new Set(names).size, names.length);
  assert.deepEqual([...names].sort(), [...SUITE_NAMES].sort());
});

test("the recursive tree retains arbitrary-depth ancestry", () => {
  const creation = flattenSuiteTree(SUITE_TREE).find(
    (entry) => entry.kind === "suite" && entry.name === "creation",
  );

  assert.deepEqual(creation, {
    kind: "suite",
    name: "creation",
    depth: 3,
    ancestors: ["full", "editor"],
  });
});

test("components is a sibling of creation below editor", () => {
  const components = flattenSuiteTree(SUITE_TREE).find(
    (entry) => entry.kind === "suite" && entry.name === "components",
  );

  assert.deepEqual(components, {
    kind: "suite",
    name: "components",
    depth: 3,
    ancestors: ["full", "editor"],
  });
});

test("design-agent is an independently selectable full-product branch", () => {
  const designAgent = flattenSuiteTree(SUITE_TREE).find(
    (entry) => entry.kind === "suite" && entry.name === "design-agent",
  );

  assert.deepEqual(designAgent, {
    kind: "suite",
    name: "design-agent",
    depth: 2,
    ancestors: ["full"],
  });
});

test("auth is an independently selectable full-product branch", () => {
  const auth = flattenSuiteTree(SUITE_TREE).find(
    (entry) => entry.kind === "suite" && entry.name === "auth",
  );

  assert.deepEqual(auth, {
    kind: "suite",
    name: "auth",
    depth: 2,
    ancestors: ["full"],
  });
});

test("smoke is the leaf below the complete creation suite", () => {
  const smoke = flattenSuiteTree(SUITE_TREE).find(
    (entry) => entry.kind === "suite" && entry.name === "smoke",
  );

  assert.deepEqual(smoke, {
    kind: "suite",
    name: "smoke",
    depth: 4,
    ancestors: ["full", "editor", "creation"],
  });
});

function availableSpecs(target: E2ETarget, name: SuiteName): readonly string[] {
  try {
    return resolveSpecSelection({ kind: "suites", names: [name] }, target);
  } catch (error) {
    if (error instanceof UnavailableSuiteError) return [];
    throw error;
  }
}

for (const target of [WEB_TARGET, MACOS_TARGET]) {
  test(`every available child is contained by its parent on ${target.id}`, () => {
    for (const { parent, child } of suiteParentChildEdges(SUITE_TREE)) {
      const childSpecs = availableSpecs(target, child);
      if (childSpecs.length === 0) continue;

      const parentSpecs = new Set(availableSpecs(target, parent));
      assert.deepEqual(
        childSpecs.filter((spec) => !parentSpecs.has(spec)),
        [],
        `${child} must be contained by ${parent}`,
      );
    }
  });
}
