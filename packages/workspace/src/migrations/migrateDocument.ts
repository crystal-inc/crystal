import { DocumentMigrationError } from './DocumentMigrationError';
import { planMigration } from './planMigration';
import type {
  DocumentMigrationFormat,
  DocumentMigrationRegistry,
  DocumentMigrationResult,
} from './types';

/**
 * Prepare an isolated upgraded snapshot. Publishing it is a storage-owned
 * decision requiring source/head fencing; this function never writes or syncs.
 * Already-current snapshots retain identity and avoid a full-document copy.
 */
export function migrateDocument(
  source: Uint8Array,
  registry: DocumentMigrationRegistry,
  format: DocumentMigrationFormat,
): DocumentMigrationResult {
  const fromVersion = format.readVersion(source);
  const plan = planMigration(fromVersion, registry);
  if (plan.length === 0)
    return {
      bytes: source,
      fromVersion,
      toVersion: fromVersion,
      appliedMigrationIds: [],
    };
  let bytes: Uint8Array = source.slice();
  const appliedMigrationIds: string[] = [];
  for (const step of plan) {
    try {
      bytes = step.migrate(bytes);
      if (
        !(bytes instanceof Uint8Array) ||
        format.readVersion(bytes) !== step.toVersion
      ) {
        throw new Error(`expected output version ${step.toVersion}`);
      }
    } catch (cause) {
      throw new DocumentMigrationError(
        'DOCUMENT_MIGRATION_FAILED',
        `${registry.family}: migration ${step.id} failed`,
        { cause },
      );
    }
    appliedMigrationIds.push(step.id);
  }
  return {
    bytes,
    fromVersion,
    toVersion: registry.currentVersion,
    appliedMigrationIds,
  };
}
