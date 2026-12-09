import {
  TARGET_AUTOMATION_PROFILE_ORDER,
  assertAutomationProfileTargets,
  type AutomationProfile,
  type AutomationProfileId,
} from '../harness/core/runtime/automationProfile.ts';
import type { E2ETarget } from '../harness/core/runtime/target.ts';
import {
  e2eSpec,
  executionForSpec,
  isSpecProfileEligible,
  type WdioSuiteSpecs,
} from './suites.ts';

export interface ProfileExecutionPartition {
  readonly profile: AutomationProfile;
  readonly specs: WdioSuiteSpecs;
  readonly concreteSpecs: readonly string[];
}

export interface TargetExecutionPlan {
  readonly target: E2ETarget;
  readonly partitions: readonly ProfileExecutionPartition[];
}

export type ProfileSelection =
  | Readonly<{ mode: 'auto' }>
  | Readonly<{ mode: 'forced'; profile: AutomationProfile }>;

export interface TargetExecutionPlanInput {
  readonly target: E2ETarget;
  readonly concreteSpecs: readonly string[];
  readonly profileSelection: ProfileSelection;
}

export class UnavailableSpecProfileError extends Error {
  readonly specPath: string;
  readonly targetId: E2ETarget['id'];
  readonly profileId: AutomationProfileId;

  constructor(
    specPath: string,
    targetId: E2ETarget['id'],
    profileId: AutomationProfileId,
  ) {
    super(
      `E2E spec ${JSON.stringify(specPath)} is unavailable on automation profile ${JSON.stringify(profileId)} for target ${JSON.stringify(targetId)}`,
    );
    this.name = 'UnavailableSpecProfileError';
    this.specPath = specPath;
    this.targetId = targetId;
    this.profileId = profileId;
  }
}

export class NoEligibleAutomationProfileError extends Error {
  readonly specPath: string;
  readonly targetId: E2ETarget['id'];

  constructor(specPath: string, targetId: E2ETarget['id']) {
    super(
      `E2E spec ${JSON.stringify(specPath)} has no eligible automation profile for target ${JSON.stringify(targetId)}`,
    );
    this.name = 'NoEligibleAutomationProfileError';
    this.specPath = specPath;
    this.targetId = targetId;
  }
}

function buildWdioSpecs(concreteSpecs: readonly string[]): WdioSuiteSpecs {
  const resettable: string[] = [];
  const isolated: string[] = [];

  for (const spec of concreteSpecs) {
    const destination =
      executionForSpec(spec) === 'resettable' ? resettable : isolated;
    destination.push(e2eSpec(spec));
  }

  const specs: WdioSuiteSpecs = [];
  if (resettable.length > 0) specs.push(resettable);
  specs.push(...isolated);
  return specs;
}

function createPartition(
  profile: AutomationProfile,
  concreteSpecs: readonly string[],
): ProfileExecutionPartition {
  return {
    profile,
    specs: buildWdioSpecs(concreteSpecs),
    concreteSpecs,
  };
}

export function createTargetExecutionPlan({
  target,
  concreteSpecs,
  profileSelection,
}: TargetExecutionPlanInput): TargetExecutionPlan {
  if (profileSelection.mode === 'forced') {
    const { profile } = profileSelection;
    assertAutomationProfileTargets(profile, target);
    for (const spec of concreteSpecs) {
      if (!isSpecProfileEligible(target, profile, spec)) {
        throw new UnavailableSpecProfileError(spec, target.id, profile.id);
      }
    }
    return {
      target,
      partitions: [createPartition(profile, concreteSpecs)],
    };
  }

  const profiles: readonly AutomationProfile[] =
    TARGET_AUTOMATION_PROFILE_ORDER[target.id];
  const assignments = profiles.map((profile) => ({
    profile,
    concreteSpecs: [] as string[],
  }));

  for (const spec of concreteSpecs) {
    const owner = assignments.find(({ profile }) =>
      isSpecProfileEligible(target, profile, spec),
    );
    if (owner === undefined) {
      throw new NoEligibleAutomationProfileError(spec, target.id);
    }
    owner.concreteSpecs.push(spec);
  }

  return {
    target,
    partitions: assignments.map(({ profile, concreteSpecs: assignedSpecs }) =>
      createPartition(profile, assignedSpecs),
    ),
  };
}
