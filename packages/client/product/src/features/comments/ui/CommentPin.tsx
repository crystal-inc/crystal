import type { CommentThread } from '@repo/workspace';
import { cn } from '@repo/ui-kit/utils/cn';
import { CommentAvatar } from './CommentAvatar';
import { commentAuthorName } from './commentCopy';

/**
 * A thread's pin: a raised bubble whose point (bottom-left) sits on the
 * anchor. Hovering or focusing it grows the bubble up and to the right into a
 * preview of the first message, so a thread can be read without opening it.
 */
export function CommentPin({
  thread,
  left,
  top,
  active,
  onOpen,
}: {
  thread: CommentThread;
  left: number;
  top: number;
  active: boolean;
  onOpen(): void;
}) {
  const first = thread.messages[0];
  const author = first?.author ?? thread.createdBy;
  const replies = thread.messages.length - 1;
  const name = commentAuthorName(author);
  return (
    <button
      type='button'
      aria-label={`Comment by ${name}${replies > 0 ? `, ${replies} ${replies === 1 ? 'reply' : 'replies'}` : ''}`}
      aria-pressed={active}
      data-comment-pin={thread.id}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn(
        'dashboard-surface group/pin pointer-events-auto absolute flex -translate-y-full items-start rounded-[16px] rounded-bl-[4px] p-1 text-left transition-[padding] duration-200 ease-out hover:pr-3 focus-visible:pr-3 focus-visible:outline-none',
        active && 'pr-1',
      )}
      style={{
        left,
        top,
        background: 'var(--dashboard-raised)',
        boxShadow: 'var(--dashboard-shadow-raised)',
      }}
    >
      <CommentAvatar author={author} />
      {/* The preview: no width until hovered, then the first message. */}
      <span
        className={cn(
          'grid max-w-0 grid-rows-[0fr] overflow-hidden opacity-0 transition-[max-width,grid-template-rows,opacity] duration-200 ease-out',
          !active &&
            'group-hover/pin:max-w-[248px] group-hover/pin:grid-rows-[1fr] group-hover/pin:opacity-100 group-focus-visible/pin:max-w-[248px] group-focus-visible/pin:grid-rows-[1fr] group-focus-visible/pin:opacity-100',
        )}
      >
        <span className='flex min-h-0 w-[248px] flex-col pt-[3px] pb-[3px] pl-2'>
          <span className='text-[13px] leading-[18px] font-medium text-[var(--dashboard-text)]'>
            {name}
          </span>
          <span className='line-clamp-3 text-[13px] leading-[18px] whitespace-pre-wrap break-words text-[var(--dashboard-text-secondary)]'>
            {first?.deleted ? 'Message deleted' : first?.body}
          </span>
          {replies > 0 ? (
            <span className='pt-1 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {replies} {replies === 1 ? 'reply' : 'replies'}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}
