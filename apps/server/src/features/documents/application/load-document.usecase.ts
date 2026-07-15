import type { DocumentId, DocumentSnapshot } from '../domain/document.types'
import type { DocumentProtocolPort } from '../domain/ports/document-protocol.port'
import type { DocumentRuntimePort } from '../domain/ports/document-runtime.port'
import type { DocumentStorePort } from '../domain/ports/document-store.port'
import type { SnapshotStorePort } from '../domain/ports/snapshot-store.port'
import { DocumentNotFoundError } from '../domain/document.errors'

export interface LoadDocumentDeps {
  snapshots: SnapshotStorePort
  store: DocumentStorePort
  protocol: DocumentProtocolPort
  runtime: DocumentRuntimePort
}

/**
 * Rehydrate a document: read the latest snapshot, validate its exact canonical version, read the
 * trailing op-log updates since the snapshot seq, and load the whole thing into the runtime.
 * Returns the validated head snapshot for the caller.
 *
 */
export type LoadDocumentUseCase = (documentId: DocumentId) => Promise<DocumentSnapshot>

export function createLoadDocumentUseCase(deps: LoadDocumentDeps): LoadDocumentUseCase {
  return async (documentId) => {
    const snapshot = await deps.snapshots.readLatest(documentId)
    if (!snapshot) {
      throw new DocumentNotFoundError(`Document ${documentId} has no persisted snapshot`)
    }

    deps.protocol.assertCurrentVersion(snapshot.version)
    const trailingUpdates = await deps.store.readUpdatesSince(documentId, snapshot.serverSeq)
    await deps.runtime.loadSnapshot(
      snapshot,
      trailingUpdates.map(({ update }) => update),
    )
    return snapshot
  }
}
