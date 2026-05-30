import type { Comment, CommentId, ThreadId } from '../comment.types'

/**
 * Persists individual COMMENTS (the messages within a thread). Postgres in prod, a stub in tests.
 * Thread-level metadata + status live in the {@link ThreadRepositoryPort}.
 *
 * SKELETON: interface only.
 */
export interface CommentRepositoryPort {
  create(comment: Comment): Promise<Comment>

  findById(id: CommentId): Promise<Comment | null>

  /** Patch a comment's body + re-parsed mentions, stamping `editedAt`. */
  update(id: CommentId, body: string, mentions: Comment['mentions'], editedAt: number): Promise<Comment>

  delete(id: CommentId): Promise<void>

  /** All comments in a thread, oldest-first (the conversation view). */
  listForThread(threadId: ThreadId): Promise<readonly Comment[]>

  /** How many comments remain in a thread (the thread is deletable when this hits 0). */
  countForThread(threadId: ThreadId): Promise<number>
}
