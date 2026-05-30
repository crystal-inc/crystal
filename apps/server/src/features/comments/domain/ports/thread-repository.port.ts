import type { DocumentId, Thread, ThreadId, ThreadStatus } from '../comment.types'

/**
 * Persists comment THREADS (the anchored conversations + their status). Postgres in prod, a stub in
 * tests. The per-message rows live in the {@link CommentRepositoryPort}.
 *
 * SKELETON: interface only.
 */
export interface ThreadRepositoryPort {
  create(thread: Thread): Promise<Thread>

  findById(id: ThreadId): Promise<Thread | null>

  /** Flip a thread's status (resolve / reopen), stamping who + when. */
  setStatus(id: ThreadId, status: ThreadStatus, by: Thread['createdBy'], at: number): Promise<Thread>

  /** Bump `lastCommentAt` when a new comment lands (sort + unread signal). */
  touch(id: ThreadId, at: number): Promise<void>

  /** List threads in a document, optionally filtered by status (the comments sidebar). */
  listForDocument(documentId: DocumentId, status?: ThreadStatus): Promise<readonly Thread[]>

  /** Remove a thread (only when it has no remaining comments). */
  delete(id: ThreadId): Promise<void>
}
