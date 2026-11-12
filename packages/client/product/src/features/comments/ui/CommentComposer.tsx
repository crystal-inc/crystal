import { useState } from 'react';
import { MAX_COMMENT_BODY_LENGTH } from '@repo/workspace';
import { ChevronRight } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { commentErrorMessage } from './commentCopy';
import { containKeys, containWheel } from './containComments';
import { COMMENT_CARD_CLASS, COMMENT_CARD_STYLE } from './commentSurface';

/**
 * A text field that sends on Enter (Shift+Enter for a new line) and cancels on
 * Escape: the dashboard prompt's field and round send button, at card size.
 * `onSubmit` may throw; its message is shown and the text kept.
 */
export function CommentInput({
  label,
  placeholder,
  submitLabel,
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder: string;
  submitLabel: string;
  autoFocus?: boolean;
  onSubmit(body: string): void;
  onCancel?(): void;
}) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const empty = body.trim().length === 0;
  const submit = () => {
    if (empty) return;
    try {
      onSubmit(body);
      setBody('');
      setError(null);
    } catch (caught) {
      setError(commentErrorMessage(caught));
    }
  };
  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-end gap-1 rounded-[10px] bg-[var(--dashboard-field)] py-1 pr-1 pl-2.5'>
        <CommentTextarea
          label={label}
          placeholder={placeholder}
          value={body}
          autoFocus={autoFocus}
          onChange={setBody}
          onSubmit={submit}
          onCancel={onCancel}
        />
        <button
          type='button'
          aria-label={submitLabel}
          title={submitLabel}
          disabled={empty}
          onClick={submit}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-[8px] transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:bg-[var(--dashboard-hover)] focus-visible:outline-none disabled:pointer-events-none',
            empty
              ? 'text-[var(--dashboard-text-tertiary)]'
              : 'text-[var(--dashboard-text)]',
          )}
        >
          <ChevronRight aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </div>
      {error ? <CommentError message={error} /> : null}
    </div>
  );
}

/** The bare text area: grows with its text, Enter submits, Escape cancels. */
export function CommentTextarea({
  label,
  placeholder,
  value,
  autoFocus,
  onChange,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder?: string;
  value: string;
  autoFocus?: boolean;
  onChange(value: string): void;
  onSubmit(): void;
  onCancel?(): void;
}) {
  return (
    <textarea
      aria-label={label}
      placeholder={placeholder}
      value={value}
      rows={1}
      maxLength={MAX_COMMENT_BODY_LENGTH}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          onSubmit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          onCancel?.();
        }
      }}
      className='field-sizing-content max-h-40 min-h-7 flex-1 resize-none self-center bg-transparent py-1 text-[13px] leading-5 text-[var(--dashboard-text)] outline-none placeholder:text-[var(--dashboard-text-tertiary)]'
    />
  );
}

export function CommentError({ message }: { message: string }) {
  return (
    <p
      role='alert'
      className='px-1 text-[12px] leading-4 text-[var(--dashboard-danger)]'
    >
      {message}
    </p>
  );
}

/** The card that writes a new thread, beside where it will be pinned. */
export function CommentComposer({
  left,
  top,
  onSubmit,
  onCancel,
}: {
  left: number;
  top: number;
  onSubmit(body: string): void;
  onCancel(): void;
}) {
  return (
    <div
      role='dialog'
      aria-label='New comment'
      ref={containWheel}
      className={cn(COMMENT_CARD_CLASS, 'w-[300px] p-2')}
      style={{ ...COMMENT_CARD_STYLE, left: left + 12, top: top - 20 }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={containKeys}
    >
      <CommentInput
        label='Comment'
        placeholder='Add a comment'
        submitLabel='Post'
        autoFocus
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    </div>
  );
}
