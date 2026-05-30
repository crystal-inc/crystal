import type { DocumentSnapshot, DocumentVersion } from '../document.types'

/**
 * The versioning + migration seam (spec §8.6 `document-protocol`). Documents live for years, so
 * migration is part of the engine, NOT an ad-hoc route util. Migrations are DETERMINISTIC and run
 * snapshot-version → current on load, covered by a compatibility test suite. This port never runs in
 * a route handler — only behind the `runMigrations` use-case.
 *
 * SKELETON: interface only.
 */
export interface DocumentProtocolPort {
  /** The current document-schema + protocol version this server writes. */
  currentVersion(): DocumentVersion

  /** Whether a snapshot at `version` needs migrating to the current version. */
  needsMigration(version: DocumentVersion): boolean

  /**
   * Migrate a snapshot forward to the current version. Deterministic; the input snapshot is not
   * mutated — a new, migrated snapshot is returned.
   */
  migrate(snapshot: DocumentSnapshot): Promise<DocumentSnapshot>

  /** Whether this server can read a snapshot at `version` at all (hard floor for very old data). */
  isSupported(version: DocumentVersion): boolean
}
