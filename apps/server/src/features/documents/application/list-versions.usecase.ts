import type { DocumentId, DocumentVersion, ServerSeq } from '../domain/document.types'
import type { SnapshotStorePort } from '../domain/ports/snapshot-store.port'

export interface ListVersionsDeps {
  snapshots: SnapshotStorePort
}

/** One entry in a document's version history (a persisted snapshot's seq + version metadata). */
export interface VersionListing {
  serverSeq: ServerSeq
  version: DocumentVersion
  createdAt: number
}

/**
 * List a document's persisted snapshot versions (newest first) for the version-history UI.
 *
 * SKELETON: throws `not implemented`.
 */
export type ListVersionsUseCase = (documentId: DocumentId) => Promise<readonly VersionListing[]>

export function createListVersionsUseCase(_deps: ListVersionsDeps): ListVersionsUseCase {
  return () => {
    throw new Error('listVersions: not implemented')
  }
}
