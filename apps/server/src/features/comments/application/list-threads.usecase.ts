import type { DocumentId, Thread, ThreadStatus } from '../domain/comment.types'
import type { ThreadRepositoryPort } from '../domain/ports/thread-repository.port'

export interface ListThreadsDeps {
  threads: ThreadRepositoryPort
}

/**
 * List a document's comment threads for the comments sidebar / canvas pins, optionally filtered by
 * status (open / resolved). Read-only.
 *
 * SKELETON: throws `not implemented`.
 */
export type ListThreadsUseCase = (
  documentId: DocumentId,
  status?: ThreadStatus,
) => Promise<readonly Thread[]>

export function createListThreadsUseCase(_deps: ListThreadsDeps): ListThreadsUseCase {
  return () => {
    throw new Error('listThreads: not implemented')
  }
}
