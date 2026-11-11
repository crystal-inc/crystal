import {
  planVersionMigration,
  VersionMigrationError,
} from '@repo/shared/compatibility';
import { DocumentMigrationError } from './DocumentMigrationError';
import type { DocumentMigration, DocumentMigrationRegistry } from './types';

/** Keep the document owner's public error contract while sharing pure planning. */
export function planMigration(
  storedVersion: number,
  registry: DocumentMigrationRegistry,
): readonly DocumentMigration[] {
  try {
    return planVersionMigration(storedVersion, registry);
  } catch (error) {
    if (!(error instanceof VersionMigrationError)) throw error;
    const codes = {
      INVALID_REGISTRY: 'INVALID_MIGRATION_REGISTRY',
      UNSUPPORTED_VERSION: 'UNSUPPORTED_DOCUMENT_VERSION',
      MISSING_STEP: 'MISSING_DOCUMENT_MIGRATION',
    } as const;
    throw new DocumentMigrationError(
      codes[error.code],
      error.code === 'UNSUPPORTED_VERSION'
        ? `${registry.family}: unsupported document version ${storedVersion}`
        : error.message,
    );
  }
}
