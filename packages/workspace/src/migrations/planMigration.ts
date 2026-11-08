import { DocumentMigrationError } from './DocumentMigrationError';
import type { DocumentMigration, DocumentMigrationRegistry } from './types';

const validVersion = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0;

/** Plan the complete ordered path before any conversion is allowed to run. */
export function planMigration(
  storedVersion: number,
  registry: DocumentMigrationRegistry,
): readonly DocumentMigration[] {
  const invalid = (reason: string): never => {
    throw new DocumentMigrationError(
      'INVALID_MIGRATION_REGISTRY',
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
  const bySource = new Map<number, DocumentMigration>();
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
  ) {
    throw new DocumentMigrationError(
      'UNSUPPORTED_DOCUMENT_VERSION',
      `${registry.family}: unsupported document version ${storedVersion}`,
    );
  }
  const plan: DocumentMigration[] = [];
  for (let version = storedVersion; version < registry.currentVersion; ) {
    const step = bySource.get(version);
    if (!step)
      throw new DocumentMigrationError(
        'MISSING_DOCUMENT_MIGRATION',
        `${registry.family}: no migration from version ${version}`,
      );
    plan.push(step);
    version = step.toVersion;
  }
  return plan;
}
