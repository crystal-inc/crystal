export interface VersionMigrationStep {
  readonly id: string;
  readonly fromVersion: number;
  readonly toVersion: number;
}

export interface VersionMigrationRegistry<Step extends VersionMigrationStep> {
  readonly family: string;
  readonly minimumVersion: number;
  readonly currentVersion: number;
  readonly steps: readonly Step[];
}

export class VersionMigrationError extends Error {
  readonly code: 'INVALID_REGISTRY' | 'UNSUPPORTED_VERSION' | 'MISSING_STEP';

  constructor(code: VersionMigrationError['code'], message: string) {
    super(message);
    this.name = 'VersionMigrationError';
    this.code = code;
  }
}

const validVersion = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0;

/** Plan the complete path before an owner executes or publishes any changes. */
export function planVersionMigration<Step extends VersionMigrationStep>(
  storedVersion: number,
  registry: VersionMigrationRegistry<Step>,
): readonly Step[] {
  const invalid = (reason: string): never => {
    throw new VersionMigrationError(
      'INVALID_REGISTRY',
      `${registry.family}: ${reason}`,
    );
  };
  if (
    !registry.family.trim() ||
    !validVersion(registry.minimumVersion) ||
    !validVersion(registry.currentVersion) ||
    registry.minimumVersion > registry.currentVersion
  )
    invalid('invalid format/version range');
  const bySource = new Map<number, Step>();
  const ids = new Set<string>();
  for (const step of registry.steps) {
    if (
      !step.id.trim() ||
      ids.has(step.id) ||
      bySource.has(step.fromVersion) ||
      !validVersion(step.fromVersion) ||
      step.toVersion !== step.fromVersion + 1 ||
      step.fromVersion < registry.minimumVersion ||
      step.toVersion > registry.currentVersion
    )
      invalid(`ambiguous or invalid step ${step.id}`);
    ids.add(step.id);
    bySource.set(step.fromVersion, step);
  }
  if (
    !validVersion(storedVersion) ||
    storedVersion < registry.minimumVersion ||
    storedVersion > registry.currentVersion
  )
    throw new VersionMigrationError(
      'UNSUPPORTED_VERSION',
      `${registry.family}: unsupported version ${storedVersion}`,
    );
  const plan: Step[] = [];
  for (
    let version = registry.minimumVersion;
    version < registry.currentVersion;
  ) {
    const step = bySource.get(version);
    if (!step)
      throw new VersionMigrationError(
        'MISSING_STEP',
        `${registry.family}: no migration from version ${version}`,
      );
    if (version >= storedVersion) plan.push(step);
    version = step.toVersion;
  }
  return plan;
}
