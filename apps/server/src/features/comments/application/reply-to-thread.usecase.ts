import type { AuthorId, Comment, ThreadId } from '../domain/comment.types'
import type { CommentRepositoryPort } from '../domain/ports/comment-repository.port'
import type { MentionResolverPort } from '../domain/ports/mention-resolver.port'
import type { ThreadRepositoryPort } from '../domain/ports/thread-repository.port'

export interface ReplyToThreadDeps {
  threads: ThreadRepositoryPort
  comments: CommentRepositoryPort
  mentions: MentionResolverPort
}

/**
 * Append a reply to an existing thread: confirm the thread exists + is OPEN (a resolved thread maps
 * to `ThreadResolvedError`), resolve @mentions, persist the comment, bump `lastCommentAt`. Maps a
 * missing thread to `CommentNotFoundError`.
 *
 * SKELETON: throws `not implemented`.
 */
export type ReplyToThreadUseCase = (input: ReplyToThreadInput) => Promise<Comment>

export interface ReplyToThreadInput {
  threadId: ThreadId
  authorId: AuthorId
  body: string
}

export function createReplyToThreadUseCase(_deps: ReplyToThreadDeps): ReplyToThreadUseCase {
  return () => {
    throw new Error('replyToThread: not implemented')
  }
}
