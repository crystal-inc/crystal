import type { Logger } from 'pino'
import type { DocumentId, Thread, ThreadId, ThreadStatus } from '../../domain/comment.types'
import type { ThreadRepositoryPort } from '../../domain/ports/thread-repository.port'

export interface PostgresThreadRepositoryDeps {
  logger?: Logger
}

/**
 * Postgres-backed `ThreadRepositoryPort` (the anchored conversations + their status). Placeholder for
 * the real DB wiring (no `pg`/Prisma dependency added yet). Split from the comment repository so the
 * thread-status transitions (resolve / reopen) and the message rows evolve independently.
 *
 * SKELETON: throws `not implemented`.
 */
export function createPostgresThreadRepositoryAdapter(
  _deps: PostgresThreadRepositoryDeps,
): ThreadRepositoryPort {
  return {
    create(_thread: Thread): Promise<Thread> {
      throw new Error('threadRepository.create: not implemented')
    },
    findById(_id: ThreadId): Promise<Thread | null> {
      throw new Error('threadRepository.findById: not implemented')
    },
    setStatus(
      _id: ThreadId,
      _status: ThreadStatus,
      _by: Thread['createdBy'],
      _at: number,
    ): Promise<Thread> {
      throw new Error('threadRepository.setStatus: not implemented')
    },
    touch(_id: ThreadId, _at: number): Promise<void> {
      throw new Error('threadRepository.touch: not implemented')
    },
    listForDocument(_documentId: DocumentId, _status?: ThreadStatus): Promise<readonly Thread[]> {
      throw new Error('threadRepository.listForDocument: not implemented')
    },
    delete(_id: ThreadId): Promise<void> {
      throw new Error('threadRepository.delete: not implemented')
    },
  }
}
