import {
  DocumentSchemaVersionError,
  MigrationFailedError,
} from '../../domain/document.errors'
import {
  CURRENT_DOCUMENT_PROTOCOL_VERSION,
  CURRENT_DOCUMENT_SCHEMA_VERSION,
  type DocumentFormatVersion,
  type DocumentSnapshot,
} from '../../domain/document.types'
import type {
  DocumentMigration,
  DocumentProtocolPort,
} from '../../domain/ports/document-protocol.port'

const CURRENT_VERSION: DocumentFormatVersion = Object.freeze({
  documentSchemaVersion: CURRENT_DOCUMENT_SCHEMA_VERSION,
  protocolVersion: CURRENT_DOCUMENT_PROTOCOL_VERSION,
})

/**
 * Owns the deterministic snapshot migration chain. Pre-production ships with an empty registry:
 * current snapshots pass by identity and every older/unknown format fails closed. Future releases
 * add explicit adjacent steps here without changing application use-cases or persistence ports.
 */
export function createDocumentProtocolAdapter(
  options: { readonly migrations?: readonly DocumentMigration[] } = {},
): DocumentProtocolPort {
  const migrations = new Map<string, DocumentMigration>()
  for (const migration of options.migrations ?? []) {
    const key = formatKey(migration.from)
    if (migrations.has(key)) {
      throw new Error(`duplicate document migration source: ${key}`)
    }
    migrations.set(key, migration)
  }

  return Object.freeze({
    currentVersion: () => CURRENT_VERSION,
    async migrateToCurrent(input: DocumentSnapshot): Promise<DocumentSnapshot> {
      let snapshot = input
      let key = formatKey(snapshot.version)
      const currentKey = formatKey(CURRENT_VERSION)
      if (key === currentKey) return snapshot

      const visited = new Set<string>()
      while (key !== currentKey) {
        if (visited.has(key)) {
          throw new MigrationFailedError(`Document migration cycle at ${key}`)
        }
        visited.add(key)
        const migration = migrations.get(key)
        if (!migration) throw new DocumentSchemaVersionError(snapshot.version)

        let migrated: DocumentSnapshot
        try {
          migrated = await migration.migrate(snapshot)
        } catch (error) {
          throw new MigrationFailedError(
            `Document migration ${key} failed: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
        const expectedKey = formatKey(migration.to)
        const actualKey = formatKey(migrated.version)
        if (actualKey !== expectedKey) {
          throw new MigrationFailedError(
            `Document migration ${key} produced ${actualKey}; expected ${expectedKey}`,
          )
        }
        snapshot = migrated
        key = actualKey
      }
      return snapshot
    },
  })
}

function formatKey(version: unknown): string {
  if (version === null || typeof version !== 'object') {
    throw new DocumentSchemaVersionError(version)
  }
  const { documentSchemaVersion, protocolVersion } = version as Partial<DocumentFormatVersion>
  if (
    typeof documentSchemaVersion !== 'number' ||
    !Number.isSafeInteger(documentSchemaVersion) ||
    documentSchemaVersion < 0 ||
    typeof protocolVersion !== 'number' ||
    !Number.isSafeInteger(protocolVersion) ||
    protocolVersion < 0
  ) {
    throw new DocumentSchemaVersionError(version)
  }
  return `${documentSchemaVersion}:${protocolVersion}`
}
