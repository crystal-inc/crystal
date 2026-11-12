import type { CommentAuthor } from '@repo/workspace';
import { LocalMutationDeniedError } from '@repo/engine/scene';
import { CommentValidationError } from '@repo/workspace';

/** The name a message is shown under. */
export function commentAuthorName(author: CommentAuthor): string {
  return author.kind === 'agent' ? 'Crystal' : author.name || 'Someone';
}

/** One letter for a pin. */
export function commentAuthorInitial(author: CommentAuthor): string {
  return commentAuthorName(author).trim().charAt(0).toUpperCase() || '?';
}

/** A comment write that failed, in words. */
export function commentErrorMessage(error: unknown): string {
  if (error instanceof LocalMutationDeniedError)
    return "You can't comment on this file.";
  if (error instanceof CommentValidationError) return error.message;
  return "Couldn't save the comment.";
}

/** "14:05" today, else "3 Nov". */
export function commentTime(at: number, now = Date.now()): string {
  const date = new Date(at);
  const today = new Date(now);
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
