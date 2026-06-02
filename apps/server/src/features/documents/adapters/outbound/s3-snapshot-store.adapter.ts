import type { Logger } from 'pino'
import type { DocumentId, DocumentSnapshot, ServerSeq } from '../../domain/document.types'
import type { SnapshotStorePort } from '../../domain/ports/snapshot-store.port'

export interface S3SnapshotStoreDeps {
  logger?: Logger
}

/**
 * Object-storage (S3) `SnapshotStorePort`. Stores the opaque encoded snapshot blob keyed by document
 * + seq, keeps the last K. Placeholder for the real object-storage wiring (no AWS SDK dependency
 * added yet); a different bucket provider is a sibling adapter behind the same port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createS3SnapshotStoreAdapter(_deps: S3SnapshotStoreDeps): SnapshotStorePort {
  return {
    put(_snapshot: DocumentSnapshot): Promise<ServerSeq> {
      throw new Error('snapshotStore.put: not implemented')
    },
    readLatest(_documentId: DocumentId): Promise<DocumentSnapshot | null> {
      throw new Error('snapshotStore.readLatest: not implemented')
    },
    readAt(_documentId: DocumentId, _atOrBeforeSeq: ServerSeq): Promise<DocumentSnapshot | null> {
      throw new Error('snapshotStore.readAt: not implemented')
    },
    list(_documentId: DocumentId): Promise<readonly ServerSeq[]> {
      throw new Error('snapshotStore.list: not implemented')
    },
    pruneKeepingLast(_documentId: DocumentId, _keep: number): Promise<void> {
      throw new Error('snapshotStore.pruneKeepingLast: not implemented')
    },
  }
}
