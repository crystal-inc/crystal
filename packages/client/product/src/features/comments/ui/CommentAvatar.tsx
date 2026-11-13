import type { CommentAuthor } from '@repo/workspace';
import { cn } from '@repo/ui-kit/utils/cn';
import { commentAuthorInitial } from './commentCopy';

/** An author's round initial: inverse for the agent, the control well for people. */
export function CommentAvatar({
  author,
  className,
}: {
  author: CommentAuthor;
  className?: string;
}) {
  return (
    <span
      aria-hidden='true'
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
        author.kind === 'agent'
          ? 'bg-[var(--dashboard-inverse)] text-[var(--dashboard-on-inverse)]'
          : 'bg-[var(--dashboard-control)] text-[var(--dashboard-text)]',
        className,
      )}
    >
      {commentAuthorInitial(author)}
    </span>
  );
}
