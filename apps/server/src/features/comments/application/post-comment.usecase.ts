import type { AuthorId, CommentAnchor, Comment, Thread } from '../domain/comment.types'
import type { CommentRepositoryPort } from '../domain/ports/comment-repository.port'
import type { MentionResolverPort } from '../domain/ports/mention-resolver.port'
import type { ThreadRepositoryPort } from '../domain/ports/thread-repository.port'

export interface PostCommentDeps {
  threads: ThreadRepositoryPort
  comments: CommentRepositoryPort
  mentions: MentionResolverPort
}

/**
 * Open a NEW thread at an anchor with its first comment: create the thread (status `open`), resolve
 * @mentions in the body, persist the first comment, stamp `lastCommentAt`. Returns the thread + the
 * comment.
 *
 * SKELETON: throws `not implemented`.
 */
export type PostCommentUseCase = (
  input: PostCommentInput,
) => Promise<{ thread: Thread; comment: Comment }>

export interface PostCommentInput {
  authorId: AuthorId
  anchor: CommentAnchor
  body: string
}

export function createPostCommentUseCase(_deps: PostCommentDeps): PostCommentUseCase {
  return () => {
    throw new Error('postComment: not implemented')
  }
}
