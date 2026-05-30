import type { DocumentId, DocumentSnapshot } from '../domain/document.types'
import type { DocumentRuntimePort } from '../domain/ports/document-runtime.port'
import type { DocumentStorePort } from '../domain/ports/document-store.port'
import type { SnapshotStorePort } from '../domain/ports/snapshot-store.port'

export interface CreateSnapshotDeps {
  runtime: DocumentRuntimePort
  snapshots: SnapshotStorePort
  store: DocumentStorePort
}

/**
 * Take + persist a checkpoint snapshot (spec §8.5): ask the runtime to encode full state, store it,
 * compact the op-log up to its seq, and prune to the last K snapshots. Triggered by the snapshot
 * policy (every N updates / M MB / T minutes) and forced after a large import.
 *
 * SKELETON: throws `not implemented`.
 */
export type CreateSnapshotUseCase = (documentId: DocumentId) => Promise<DocumentSnapshot>

export function createCreateSnapshotUseCase(_deps: CreateSnapshotDeps): CreateSnapshotUseCase {
  return () => {
    throw new Error('createSnapshot: not implemented')
  }
}
