import type { DocumentSnapshot, DocumentVersion } from '../../domain/document.types'
import type { DocumentProtocolPort } from '../../domain/ports/document-protocol.port'

/**
 * The default `DocumentProtocolPort` — owns the current schema/protocol version constants + the
 * ordered migration chain (spec §8.6). Migrations are deterministic + covered by a compatibility
 * test suite when implemented. This is the seam that lets years-old documents load on a newer server.
 *
 * SKELETON: throws `not implemented`. The migration chain is registered here when the protocol lands.
 */
export function createDocumentProtocolAdapter(): DocumentProtocolPort {
  return {
    currentVersion(): DocumentVersion {
      throw new Error('documentProtocol.currentVersion: not implemented')
    },
    needsMigration(_version: DocumentVersion): boolean {
      throw new Error('documentProtocol.needsMigration: not implemented')
    },
    migrate(_snapshot: DocumentSnapshot): Promise<DocumentSnapshot> {
      throw new Error('documentProtocol.migrate: not implemented')
    },
    isSupported(_version: DocumentVersion): boolean {
      throw new Error('documentProtocol.isSupported: not implemented')
    },
  }
}
