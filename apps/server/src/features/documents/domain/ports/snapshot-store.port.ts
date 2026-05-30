import type { DocumentId, DocumentSnapshot, ServerSeq } from '../document.types'

/**
 * Persists versioned full-document snapshots (spec §8.5). Object storage (S3) in prod; temp dir in
 * tests. Keeps the last K snapshots; the op-log can be compacted once a snapshot covers it. A large
 * import forces a checkpoint snapshot.
 *
 * SKELETON: interface only.
 */
export interface SnapshotStorePort {
  /** Persist a snapshot; returns the stored handle/id (here the seq it was taken at). */
  put(snapshot: DocumentSnapshot): Promise<ServerSeq>

  /** Load the most recent snapshot for a document, or null if none exists yet. */
  readLatest(documentId: DocumentId): Promise<DocumentSnapshot | null>

  /** Load the snapshot taken at (or just before) a given seq — for point-in-time reload. */
  readAt(documentId: DocumentId, atOrBeforeSeq: ServerSeq): Promise<DocumentSnapshot | null>

  /** List available snapshot seqs (descending) for the version-history UI. */
  list(documentId: DocumentId): Promise<readonly ServerSeq[]>

  /** Prune all but the most recent K snapshots. */
  pruneKeepingLast(documentId: DocumentId, keep: number): Promise<void>
}
