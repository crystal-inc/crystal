import type { DocumentId, DocumentSnapshot } from '../domain/document.types'
import type { DocumentRuntimePort } from '../domain/ports/document-runtime.port'
import type { DocumentStorePort } from '../domain/ports/document-store.port'
import type { SnapshotStorePort } from '../domain/ports/snapshot-store.port'
import { DocumentNotFoundError } from '../domain/document.errors'
import type { RunMigrationsUseCase } from './run-migrations.usecase'

export interface LoadDocumentDeps {
  snapshots: SnapshotStorePort
  store: DocumentStorePort
  migrate: RunMigrationsUseCase
  runtime: DocumentRuntimePort
}

/**
 * Rehydrate a document: read the latest snapshot, advance it through the registered protocol chain,
 * then read trailing op-log updates and load the current snapshot into the runtime.
 *
 */
export type LoadDocumentUseCase = (documentId: DocumentId) => Promise<DocumentSnapshot>

export function createLoadDocumentUseCase(deps: LoadDocumentDeps): LoadDocumentUseCase {
  return async (documentId) => {
    const snapshot = await deps.snapshots.readLatest(documentId)
    if (!snapshot) {
      throw new DocumentNotFoundError(`Document ${documentId} has no persisted snapshot`)
    }

    const current = await deps.migrate(snapshot)
    const trailingUpdates = await deps.store.readUpdatesSince(documentId, current.serverSeq)
    await deps.runtime.loadSnapshot(
      current,
      trailingUpdates.map(({ update }) => update),
    )
    return current
  }
}
