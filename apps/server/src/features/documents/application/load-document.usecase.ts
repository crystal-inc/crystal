import type { DocumentId, DocumentSnapshot } from '../domain/document.types'
import type { DocumentProtocolPort } from '../domain/ports/document-protocol.port'
import type { DocumentRuntimePort } from '../domain/ports/document-runtime.port'
import type { DocumentStorePort } from '../domain/ports/document-store.port'
import type { SnapshotStorePort } from '../domain/ports/snapshot-store.port'

export interface LoadDocumentDeps {
  snapshots: SnapshotStorePort
  store: DocumentStorePort
  protocol: DocumentProtocolPort
  runtime: DocumentRuntimePort
}

/**
 * Rehydrate a document: read the latest snapshot, migrate it forward to the current version if
 * needed (via `runMigrations`), read the trailing op-log updates since the snapshot seq, and load
 * the whole thing into the runtime. Returns the (possibly migrated) head snapshot for the caller.
 *
 * SKELETON: throws `not implemented`.
 */
export type LoadDocumentUseCase = (documentId: DocumentId) => Promise<DocumentSnapshot>

export function createLoadDocumentUseCase(_deps: LoadDocumentDeps): LoadDocumentUseCase {
  return () => {
    throw new Error('loadDocument: not implemented')
  }
}
