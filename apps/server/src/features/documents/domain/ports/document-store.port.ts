import type {
  ActorId,
  DocumentId,
  DocumentUpdate,
  ServerSeq,
} from '../document.types'

/**
 * The append-only op-log (spec's `document-op-log`). Persists every accepted update in server-seq
 * order and the document-metadata row. Postgres in prod; in-memory in tests. The op-log is the
 * authoritative ordered history; it may be compacted after a snapshot.
 *
 * SKELETON: interface only.
 */
export interface DocumentStorePort {
  /** Whether a document row exists (cheap existence check before load). */
  exists(documentId: DocumentId): Promise<boolean>

  /** Create the document-metadata row (first write / on creation). */
  createDocument(documentId: DocumentId, actorId: ActorId): Promise<void>

  /**
   * Append an update to the op-log, assigning the next monotonic server seq atomically with the
   * write. Returns the persisted entry (with its assigned seq).
   */
  append(update: Omit<DocumentUpdate, 'serverSeq'>): Promise<DocumentUpdate>

  /** Read updates with `serverSeq > afterSeq`, ascending — drives resync `missingUpdates`. */
  readUpdatesSince(documentId: DocumentId, afterSeq: ServerSeq): Promise<readonly DocumentUpdate[]>

  /** The latest server seq for a document (0 if none). */
  latestSeq(documentId: DocumentId): Promise<ServerSeq>

  /** Compact the op-log up to (and including) a seq once a snapshot covers it. */
  compactUpTo(documentId: DocumentId, throughSeq: ServerSeq): Promise<void>
}
