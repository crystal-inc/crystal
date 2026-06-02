import type { AuthorId, Thread, ThreadId } from '../domain/comment.types'
import type { ThreadRepositoryPort } from '../domain/ports/thread-repository.port'

export interface SetThreadStatusDeps {
  threads: ThreadRepositoryPort
}

/**
 * Resolve / reopen a thread. `resolve` marks it `resolved` (stamping who + when); `reopen` returns it
 * to `open` (clearing the resolve stamp). Both map a missing thread to `CommentNotFoundError`.
 * Grouped into one use-case (mirrors auth's `signOut.{current,everywhere}`) because they are the two
 * directions of the same status transition.
 *
 * SKELETON: throws `not implemented`.
 */
export interface SetThreadStatusUseCase {
  resolve(threadId: ThreadId, by: AuthorId): Promise<Thread>
  reopen(threadId: ThreadId, by: AuthorId): Promise<Thread>
}

export function createSetThreadStatusUseCase(_deps: SetThreadStatusDeps): SetThreadStatusUseCase {
  return {
    resolve() {
      throw new Error('resolveThread: not implemented')
    },
    reopen() {
      throw new Error('reopenThread: not implemented')
    },
  }
}
