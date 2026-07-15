import { DocumentSchemaVersionError } from '../../domain/document.errors'
import { CURRENT_DOCUMENT_SCHEMA_VERSION } from '../../domain/document.types'
import type { DocumentProtocolPort } from '../../domain/ports/document-protocol.port'

/**
 * Validates snapshots against Glaze's one canonical pre-production document format. It deliberately
 * has no conversion path: invalid development data fails at the boundary and remains unchanged.
 */
export function createDocumentProtocolAdapter(): DocumentProtocolPort {
  return {
    assertCurrentVersion(version: unknown): void {
      if (
        version === null ||
        typeof version !== 'object' ||
        (version as { schemaVersion?: unknown }).schemaVersion !== CURRENT_DOCUMENT_SCHEMA_VERSION
      ) {
        throw new DocumentSchemaVersionError(
          version === null || typeof version !== 'object'
            ? undefined
            : (version as { schemaVersion?: unknown }).schemaVersion,
        )
      }
    },
  }
}
