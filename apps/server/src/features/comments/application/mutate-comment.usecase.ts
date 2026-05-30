import type { AuthorId, Comment, CommentId } from '../domain/comment.types'
import type { CommentRepositoryPort } from '../domain/ports/comment-repository.port'
import type { MentionResolverPort } from '../domain/ports/mention-resolver.port'
import type { ThreadRepositoryPort } from '../domain/ports/thread-repository.port'

export interface MutateCommentDeps {
  comments: CommentRepositoryPort
  threads: ThreadRepositoryPort
  mentions: MentionResolverPort
}

/**
 * Edit / delete a comment — author-gated. `edit` re-parses @mentions + stamps `editedAt`; `remove`
 * deletes the comment and, when it was the thread's last comment, the thread too. Both reject a
 * non-author with `CommentEditForbiddenError` and a missing comment with `CommentNotFoundError`.
 * Grouped into one use-case (mirrors auth's `signOut.{current,everywhere}`) because both are
 * author-scoped mutations of an existing comment.
 *
 * SKELETON: throws `not implemented`.
 */
export interface MutateCommentUseCase {
  edit(input: EditCommentInput): Promise<Comment>
  remove(commentId: CommentId, by: AuthorId): Promise<void>
}

export interface EditCommentInput {
  commentId: CommentId
  /** The actor performing the edit; must equal the comment's author. */
  by: AuthorId
  body: string
}

export function createMutateCommentUseCase(_deps: MutateCommentDeps): MutateCommentUseCase {
  return {
    edit() {
      throw new Error('editComment: not implemented')
    },
    remove() {
      throw new Error('deleteComment: not implemented')
    },
  }
}
