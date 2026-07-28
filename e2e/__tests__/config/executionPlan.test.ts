import assert from "node:assert/strict";
import test from "node:test";

import {
  UnavailableSpecProfileError,
  createTargetExecutionPlan,
  type ProfileExecutionPartition,
  type TargetExecutionPlan,
} from "../../config/executionPlan.ts";
import {
  e2eSpec,
  resolveSpecSelection,
  type SpecSelection,
} from "../../config/suites.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  type AutomationProfileId,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../harness/core/runtime/target.ts";

function automaticPlan(selection: SpecSelection): TargetExecutionPlan {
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

test("automatic ownership prefers Embedded for ordinary creation", () => {
  const spec = "specs/editor/creation/create-frame.e2e.ts";
  const plan = automaticPlan({ kind: "spec", path: spec });

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    spec,
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
});

test("automatic smoke ownership runs only Frame on Embedded", () => {
  const plan = automaticPlan({ kind: "suites", names: ["smoke"] });
  const frameSpec = "specs/editor/creation/create-frame.e2e.ts";

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    frameSpec,
  ]);
  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).specs, [
    [e2eSpec(frameSpec)],
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).specs, []);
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

test("forcing native-pointer gates to Mac2 fails with typed context", () => {
  const spec = "specs/editor/creation/native-pointer.gate.e2e.ts";

  assert.throws(
    () =>
      createTargetExecutionPlan({
        target: MACOS_TARGET,
        concreteSpecs: [spec],
        profileSelection: {
          mode: "forced",
          profile: MACOS_MAC2_PROFILE,
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof UnavailableSpecProfileError);
      assert.equal(error.specPath, spec);
      assert.equal(error.targetId, MACOS_TARGET.id);
      assert.equal(error.profileId, MACOS_MAC2_PROFILE.id);
      return true;
    },
  );
});

test("overlapping full selection is assigned exactly once", () => {
  const candidates = resolveSpecSelection(
    { kind: "suites", names: ["full"] },
    MACOS_TARGET,
  );
  const plan = automaticPlan({ kind: "suites", names: ["full"] });
  const assigned = plan.partitions.flatMap(
    (candidate) => candidate.concreteSpecs,
  );

  assert.deepEqual(assigned, candidates);
  assert.equal(new Set(assigned).size, candidates.length);
  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).specs, [
    candidates.map((spec) => e2eSpec(spec)),
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).specs, []);
});

test("forced Embedded keeps resettable creation specs in one shared group", () => {
  const candidates = resolveSpecSelection(
    { kind: "suites", names: ["creation"] },
    MACOS_TARGET,
  );
  const plan = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: candidates,
    profileSelection: {
      mode: "forced",
      profile: MACOS_EMBEDDED_PROFILE,
    },
  });

  assert.deepEqual(plan.partitions[0]?.specs, [
    candidates.map((spec) => e2eSpec(spec)),
  ]);
  assert.equal(candidates.length, 9);
});
