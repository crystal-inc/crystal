import assert from "node:assert/strict";
import test from "node:test";

import {
  UnavailableSpecProfileError,
  createTargetExecutionPlan,
  type ProfileExecutionPartition,
  type TargetExecutionPlan,
} from "../../config/executionPlan.ts";
import {
  ISOLATED_SPECS,
  e2eSpec,
  executionForSpec,
  resolveSpecSelection,
} from "../../config/suites.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  type AutomationProfileId,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../harness/core/runtime/target.ts";

function automaticPlan(
  selection:
    | Readonly<{
        kind: "suite";
        name: "creation" | "full" | "macos-shell" | "renderer";
      }>
    | Readonly<{ kind: "spec"; path: string }>,
): TargetExecutionPlan {
  return createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: resolveSpecSelection(selection, MACOS_TARGET),
    profileSelection: { mode: "auto" },
  });
}

function partition(
  plan: TargetExecutionPlan,
  profileId: AutomationProfileId,
): ProfileExecutionPartition {
  const result = plan.partitions.find(
    (candidate) => candidate.profile.id === profileId,
  );
  assert.ok(result, `missing ${profileId} execution partition`);
  return result;
}

test("automatic ownership prefers Embedded for shared editor specs", () => {
  const spec = "specs/editor/auto-layout-constraints.e2e.ts";
  const plan = automaticPlan({ kind: "spec", path: spec });

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    spec,
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
});

test("renderer and macOS shell specs belong to Mac2", () => {
  for (const suite of ["renderer", "macos-shell"] as const) {
    const candidates = resolveSpecSelection(
      { kind: "suite", name: suite },
      MACOS_TARGET,
    );
    const plan = automaticPlan({ kind: "suite", name: suite });

    assert.deepEqual(
      partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs,
      [],
    );
    assert.deepEqual(
      partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs,
      candidates,
    );
  }
});

test("file import and visual editor specs fall back to Mac2", () => {
  for (const spec of [
    "specs/app/import-export.e2e.ts",
    "specs/editor/handles.e2e.ts",
  ]) {
    const plan = automaticPlan({ kind: "spec", path: spec });

    assert.deepEqual(
      partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs,
      [],
    );
    assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, [
      spec,
    ]);
  }
});

test("both native-pointer gates belong only to Embedded", () => {
  const gates = [
    "specs/editor/creation/native-pointer.delivery.gate.e2e.ts",
    "specs/editor/creation/native-pointer.gate.e2e.ts",
  ];
  const concreteSpecs = gates.flatMap((path) =>
    resolveSpecSelection({ kind: "spec", path }, MACOS_TARGET),
  );
  const plan = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs,
    profileSelection: { mode: "auto" },
  });

  assert.deepEqual(
    partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs,
    gates,
  );
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
});

test("forcing native-pointer gates to Mac2 fails on the first unsupported spec", () => {
  const gates = [
    "specs/editor/creation/native-pointer.delivery.gate.e2e.ts",
    "specs/editor/creation/native-pointer.gate.e2e.ts",
  ];
  const concreteSpecs = gates.flatMap((path) =>
    resolveSpecSelection({ kind: "spec", path }, MACOS_TARGET),
  );

  assert.throws(
    () =>
      createTargetExecutionPlan({
        target: MACOS_TARGET,
        concreteSpecs,
        profileSelection: {
          mode: "forced",
          profile: MACOS_MAC2_PROFILE,
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof UnavailableSpecProfileError);
      assert.equal(error.specPath, gates[0]);
      assert.equal(error.targetId, MACOS_TARGET.id);
      assert.equal(error.profileId, MACOS_MAC2_PROFILE.id);
      assert.match(error.message, /native-pointer\.delivery\.gate/);
      assert.match(error.message, /macos-mac2/);
      return true;
    },
  );
});

test("every full-suite candidate appears in exactly one automatic partition", () => {
  const candidates = resolveSpecSelection(
    { kind: "suite", name: "full" },
    MACOS_TARGET,
  );
  const plan = automaticPlan({ kind: "suite", name: "full" });
  const assigned = plan.partitions.flatMap(
    (candidate) => candidate.concreteSpecs,
  );

  assert.deepEqual([...assigned].sort(), [...candidates].sort());
  assert.equal(new Set(assigned).size, candidates.length);
});

test("creation retains one nested resettable group under Embedded", () => {
  const candidates = resolveSpecSelection(
    { kind: "suite", name: "creation" },
    MACOS_TARGET,
  );
  const plan = automaticPlan({ kind: "suite", name: "creation" });

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).specs, [
    candidates.map((spec) => e2eSpec(spec)),
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).specs, []);
});

test("isolated specs remain standalone WDIO entries", () => {
  const plan = automaticPlan({ kind: "suite", name: "full" });

  for (const spec of ISOLATED_SPECS) {
    const owner = plan.partitions.find((candidate) =>
      candidate.concreteSpecs.includes(spec),
    );
    assert.ok(owner, `missing owner for ${spec}`);
    const absoluteSpec = e2eSpec(spec);
    assert.ok(owner.specs.includes(absoluteSpec), `${spec} is not standalone`);
    assert.ok(
      owner.specs.every(
        (entry) => !Array.isArray(entry) || !entry.includes(absoluteSpec),
      ),
      `${spec} leaked into the resettable group`,
    );
  }
});

test("a mixed full plan preserves every resettable group and isolated entry exactly once", () => {
  const plan = automaticPlan({ kind: "suite", name: "full" });

  for (const candidate of plan.partitions) {
    assert.ok(
      candidate.concreteSpecs.length > 0,
      `${candidate.profile.id} must exercise a non-empty full partition`,
    );

    const resettableSpecs = candidate.concreteSpecs.filter(
      (spec) => executionForSpec(spec) === "resettable",
    );
    const isolatedSpecs = candidate.concreteSpecs.filter(
      (spec) => executionForSpec(spec) === "isolated",
    );
    assert.ok(
      resettableSpecs.length > 0,
      `${candidate.profile.id} must exercise resettable grouping`,
    );
    assert.ok(
      isolatedSpecs.length > 0,
      `${candidate.profile.id} must exercise isolated grouping`,
    );

    const resettableEntries =
      resettableSpecs.length === 0
        ? []
        : [resettableSpecs.map((spec) => e2eSpec(spec))];
    assert.deepEqual(candidate.specs, [
      ...resettableEntries,
      ...isolatedSpecs.map((spec) => e2eSpec(spec)),
    ]);

    const flattenedSpecs = candidate.specs.flatMap((entry) =>
      Array.isArray(entry) ? entry : [entry],
    );
    const expectedSpecs = candidate.concreteSpecs.map((spec) => e2eSpec(spec));
    assert.deepEqual(
      [...flattenedSpecs].sort(),
      [...expectedSpecs].sort(),
      `${candidate.profile.id} dropped or added a WDIO spec`,
    );
    assert.equal(
      new Set(flattenedSpecs).size,
      candidate.concreteSpecs.length,
      `${candidate.profile.id} duplicated a WDIO spec`,
    );
    assert.equal(
      flattenedSpecs.length,
      candidate.concreteSpecs.length,
      `${candidate.profile.id} changed the WDIO spec count`,
    );
  }
});
