import type { Logger } from 'pino'
import type { Comment, CommentId, ThreadId } from '../../domain/comment.types'
import type { CommentRepositoryPort } from '../../domain/ports/comment-repository.port'

export interface PostgresCommentRepositoryDeps {
  logger?: Logger
}

/**
 * Postgres-backed `CommentRepositoryPort` (the per-message rows). Placeholder for the real DB wiring
 * (no `pg`/Prisma dependency added yet).
 *
 * SKELETON: throws `not implemented`.
 */
export function createPostgresCommentRepositoryAdapter(
  _deps: PostgresCommentRepositoryDeps,
): CommentRepositoryPort {
  return {
    create(_comment: Comment): Promise<Comment> {
      throw new Error('commentRepository.create: not implemented')
    },
    findById(_id: CommentId): Promise<Comment | null> {
      throw new Error('commentRepository.findById: not implemented')
    },
    update(
      _id: CommentId,
      _body: string,
      _mentions: Comment['mentions'],
      _editedAt: number,
    ): Promise<Comment> {
      throw new Error('commentRepository.update: not implemented')
    },
    delete(_id: CommentId): Promise<void> {
      throw new Error('commentRepository.delete: not implemented')
    },
    listForThread(_threadId: ThreadId): Promise<readonly Comment[]> {
      throw new Error('commentRepository.listForThread: not implemented')
    },
    countForThread(_threadId: ThreadId): Promise<number> {
      throw new Error('commentRepository.countForThread: not implemented')
    },
  }
}
