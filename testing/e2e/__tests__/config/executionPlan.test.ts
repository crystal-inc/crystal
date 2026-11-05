import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UnavailableSpecProfileError,
  createTargetExecutionPlan,
  type ProfileExecutionPartition,
  type TargetExecutionPlan,
} from '../../config/executionPlan.ts';
import {
  e2eSpec,
  executionForSpec,
  resolveSpecSelection,
  type SpecSelection,
} from '../../config/suites.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  type AutomationProfileId,
} from '../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET } from '../../harness/core/runtime/target.ts';

function automaticPlan(selection: SpecSelection): TargetExecutionPlan {
  return createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: resolveSpecSelection(selection, MACOS_TARGET),
    profileSelection: { mode: 'auto' },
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

function expectedExecutionShape(
  concreteSpecs: readonly string[],
): Array<string | string[]> {
  const resettable = concreteSpecs
    .filter((spec) => executionForSpec(spec) === 'resettable')
    .map(e2eSpec);
  const isolated = concreteSpecs
    .filter((spec) => executionForSpec(spec) === 'isolated')
    .map(e2eSpec);
  return resettable.length > 0 ? [resettable, ...isolated] : isolated;
}

test('automatic ownership prefers Embedded for ordinary creation', () => {
  const spec = 'specs/editor/creation/create-frame.e2e.ts';
  const plan = automaticPlan({ kind: 'spec', path: spec });

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    spec,
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
});

test('automatic ownership assigns selection transforms to Embedded exactly once', () => {
  const spec = 'specs/editor/transforms/selection-transforms.e2e.ts';
  const plan = automaticPlan({ kind: 'spec', path: spec });
  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    spec,
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
  const editor = automaticPlan({ kind: 'suites', names: ['editor'] });
  assert.equal(
    editor.partitions
      .flatMap((entry) => entry.concreteSpecs)
      .filter((candidate) => candidate === spec).length,
    1,
  );
});

test('automatic ownership assigns keyboard-driven text creation to Mac2', () => {
  const spec = 'specs/editor/creation/text/text-creation.e2e.ts';
  const plan = automaticPlan({ kind: 'spec', path: spec });

  assert.deepEqual(
    partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs,
    [],
  );
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, [
    spec,
  ]);
});

test('automatic ownership assigns component override propagation only to Mac2', () => {
  const spec =
    'specs/editor/components/instance-property-overrides/instance-property-overrides.propagation.e2e.ts';
  const plan = automaticPlan({ kind: 'spec', path: spec });

  assert.deepEqual(
    partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs,
    [],
  );
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, [
    spec,
  ]);
});

test('automatic ownership assigns descendant component editing to Embedded', () => {
  const spec =
    'specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts';
  const plan = automaticPlan({ kind: 'spec', path: spec });

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    spec,
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
});

test('automatic smoke ownership runs only Frame on Embedded', () => {
  const plan = automaticPlan({ kind: 'suites', names: ['smoke'] });
  const frameSpec = 'specs/editor/creation/create-frame.e2e.ts';

  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs, [
    frameSpec,
  ]);
  assert.deepEqual(partition(plan, MACOS_EMBEDDED_PROFILE.id).specs, [
    [e2eSpec(frameSpec)],
  ]);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).specs, []);
});

test('both native-pointer gates belong only to Embedded', () => {
  const gates = [
    'specs/editor/creation/native-pointer.delivery.gate.e2e.ts',
    'specs/editor/creation/native-pointer.gate.e2e.ts',
  ];
  const concreteSpecs = gates.flatMap((path) =>
    resolveSpecSelection({ kind: 'spec', path }, MACOS_TARGET),
  );
  const plan = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs,
    profileSelection: { mode: 'auto' },
  });

  assert.deepEqual(
    partition(plan, MACOS_EMBEDDED_PROFILE.id).concreteSpecs,
    gates,
  );
  assert.deepEqual(partition(plan, MACOS_MAC2_PROFILE.id).concreteSpecs, []);
});

test('forcing native-pointer gates to Mac2 fails with typed context', () => {
  const spec = 'specs/editor/creation/native-pointer.gate.e2e.ts';

  assert.throws(
    () =>
      createTargetExecutionPlan({
        target: MACOS_TARGET,
        concreteSpecs: [spec],
        profileSelection: {
          mode: 'forced',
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

test('overlapping full selection is assigned exactly once', () => {
  const candidates = resolveSpecSelection(
    { kind: 'suites', names: ['full'] },
    MACOS_TARGET,
  );
  const plan = automaticPlan({ kind: 'suites', names: ['full'] });
  const assigned = plan.partitions.flatMap(
    (candidate) => candidate.concreteSpecs,
  );

  assert.deepEqual(assigned.toSorted(), candidates);
  assert.equal(new Set(assigned).size, candidates.length);
  // The component domain is owned by Mac2, and individual specs opt out of it
  // one at a time — so the exception is a SET, and adding another member must
  // not need this assertion rewritten a third time.
  const embeddedComponentSpecs = new Set([
    'specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts',
    'specs/editor/components/instance-property-overrides/instance-entry-guard.e2e.ts',
  ]);
  const embedded = candidates.filter(
    (spec) =>
      embeddedComponentSpecs.has(spec) ||
      (!spec.startsWith('specs/editor/creation/text/') &&
        !spec.startsWith('specs/editor/components/') &&
        spec !== 'specs/teams/native-links.e2e.ts'),
  );
  const mac2 = candidates.filter(
    (spec) =>
      spec === 'specs/teams/native-links.e2e.ts' ||
      spec.startsWith('specs/editor/creation/text/') ||
      (spec.startsWith('specs/editor/components/') &&
        !embeddedComponentSpecs.has(spec)),
  );
  assert.deepEqual(
    partition(plan, MACOS_EMBEDDED_PROFILE.id).specs,
    expectedExecutionShape(embedded),
  );
  assert.deepEqual(
    partition(plan, MACOS_MAC2_PROFILE.id).specs,
    expectedExecutionShape(mac2),
  );
});

test('forcing the complete creation suite to Embedded rejects Mac2-owned text specs', () => {
  const candidates = resolveSpecSelection(
    { kind: 'suites', names: ['creation'] },
    MACOS_TARGET,
  );
  assert.throws(
    () =>
      createTargetExecutionPlan({
        target: MACOS_TARGET,
        concreteSpecs: candidates,
        profileSelection: {
          mode: 'forced',
          profile: MACOS_EMBEDDED_PROFILE,
        },
      }),
    UnavailableSpecProfileError,
  );
  assert.equal(candidates.length, 23);
});

test('token journeys have an independent browser worker per spec', () => {
  const paths = [
    'specs/editor/tokens/tokens.authoring.e2e.ts',
    'specs/editor/tokens/tokens.cascade.e2e.ts',
    'specs/editor/tokens/tokens.effects.e2e.ts',
    'specs/editor/tokens/tokens.inspector.e2e.ts',
    'specs/editor/tokens/tokens.instance-ownership.e2e.ts',
    'specs/editor/tokens/tokens.persistence.e2e.ts',
    'specs/editor/tokens/tokens.references.e2e.ts',
  ];
  const plan = automaticPlan({ kind: 'suites', names: ['tokens'] });
  assert.deepEqual(
    partition(plan, MACOS_EMBEDDED_PROFILE.id).specs,
    paths.map(e2eSpec),
  );
});
