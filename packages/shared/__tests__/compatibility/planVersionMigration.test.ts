import { describe, expect, it } from 'vitest';
import {
  planVersionMigration,
  VersionMigrationError,
} from '../../src/compatibility';
import type {
  VersionMigrationRegistry,
  VersionMigrationStep,
} from '../../src/compatibility';

const steps = [
  { id: 'add-title', fromVersion: 1, toVersion: 2 },
  { id: 'rename-title', fromVersion: 2, toVersion: 3 },
  { id: 'add-color', fromVersion: 3, toVersion: 4 },
  { id: 'add-layout', fromVersion: 4, toVersion: 5 },
] as const;
const registry = {
  family: 'saved-layout',
  minimumVersion: 1,
  currentVersion: 5,
  steps,
};
const invalidRegistries: readonly VersionMigrationRegistry<VersionMigrationStep>[] =
  [
    { ...registry, family: '' },
    { ...registry, minimumVersion: 6 },
    { ...registry, steps: [...steps, steps[0]] },
    { ...registry, steps: [{ ...steps[0], toVersion: 3 }] },
    { ...registry, steps: [steps[0], { ...steps[1], id: steps[0].id }] },
  ];

describe('version migration planning', () => {
  it('plans every required step across skipped releases', () => {
    const plan = planVersionMigration(1, registry);
    expect(plan.map((step) => step.id)).toEqual([
      'add-title',
      'rename-title',
      'add-color',
      'add-layout',
    ]);
    expect(plan[0]).toBe(steps[0]);
  });

  it.each([
    [2, ['rename-title', 'add-color', 'add-layout']],
    [3, ['add-color', 'add-layout']],
    [4, ['add-layout']],
    [5, []],
  ] as const)(
    'plans only the remaining path from version %i',
    (version, expected) => {
      expect(
        planVersionMigration(version, registry).map((step) => step.id),
      ).toEqual(expected);
    },
  );

  it.each([0, 6, NaN, 1.5, Infinity])(
    'refuses unsupported version %s',
    (version) => {
      expect(() => planVersionMigration(version, registry)).toThrow(
        VersionMigrationError,
      );
      expect(() => planVersionMigration(version, registry)).toThrow(
        expect.objectContaining({ code: 'UNSUPPORTED_VERSION' }),
      );
    },
  );

  it('refuses an incomplete path before an owner can execute its first step', () => {
    expect(() =>
      planVersionMigration(1, {
        ...registry,
        steps: [steps[0], steps[2], steps[3]],
      }),
    ).toThrow(expect.objectContaining({ code: 'MISSING_STEP' }));
  });

  it('refuses a registry missing an earlier supported upgrade even when current data opens', () => {
    expect(() =>
      planVersionMigration(5, { ...registry, steps: steps.slice(1) }),
    ).toThrow(expect.objectContaining({ code: 'MISSING_STEP' }));
  });

  it.each(invalidRegistries)(
    'refuses an invalid registry even for current data',
    (invalid) => {
      expect(() => planVersionMigration(5, invalid)).toThrow(
        expect.objectContaining({ code: 'INVALID_REGISTRY' }),
      );
    },
  );
});
