import { useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { Loader2 } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { MAX_BEHAVIOR_DESCRIPTION_LENGTH } from '@repo/engine/nodes';
import { Properties } from '../index';

const DESCRIPTION_CLASS =
  'min-h-12 w-full resize-y rounded-md border-none p-1.5 text-control text-foreground outline-none placeholder:text-foreground-muted';

/**
 * A behavior's plain-language description. Editing it never writes it: Enter
 * (Shift+Enter for a new line) or Apply hands the text to `onApply`, which
 * asks the agent to rewrite the behavior to match. Leaving the field any other
 * way, or Escape, puts the stored text back. While a rewrite runs the field is
 * read-only and says so.
 */
export function BehaviorDescriptionField({
  label,
  stored,
  running,
  editable,
  onApply,
}: {
  label: string;
  stored: string;
  running: boolean;
  /** False when no agent can take the rewrite — the field is then read-only. */
  editable: boolean;
  onApply: (description: string) => void;
}) {
  // A draft belongs to the stored text it was typed over; once the agent
  // writes a new description the field shows that instead.
  const [draft, setDraft] = useState<{ stored: string; value: string } | null>(
    null,
  );
  const container = useRef<HTMLDivElement>(null);
  const value = draft?.stored === stored ? draft.value : stored;
  const readOnly = running || !editable;
  const next = value.trim();
  const dirty = !readOnly && next.length > 0 && value !== stored;

  const apply = () => {
    if (!dirty) return;
    setDraft(null);
    onApply(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      apply();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
      event.currentTarget.blur();
    }
  };
  // Focus moving to Apply keeps the draft; leaving the field otherwise drops it.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const to = event.relatedTarget;
    if (to instanceof Node && container.current?.contains(to)) return;
    setDraft(null);
  };

  return (
    <Properties.Field>
      <div
        ref={container}
        onBlur={onBlur}
        className='flex w-full flex-col gap-1'
      >
        <textarea
          aria-label={label}
          aria-busy={running || undefined}
          placeholder={
            editable ? 'Describe what it should do' : 'No description'
          }
          value={value}
          readOnly={readOnly}
          maxLength={MAX_BEHAVIOR_DESCRIPTION_LENGTH}
          onChange={(event) =>
            setDraft({ stored, value: event.currentTarget.value })
          }
          onKeyDown={onKeyDown}
          className={cn(DESCRIPTION_CLASS, readOnly && 'text-foreground-muted')}
          style={{ background: 'var(--panel-input-bg)' }}
        />
        {running ? (
          <span
            role='status'
            className='flex items-center gap-1 text-caption text-foreground-muted'
          >
            <Loader2
              size={12}
              aria-hidden
              className='animate-spin motion-reduce:animate-none'
            />
            Agent is rewriting this behavior…
          </span>
        ) : (
          dirty && (
            <div className='flex justify-end'>
              <button
                type='button'
                // WebKit does not focus a clicked button, so the field's blur
                // would see no relatedTarget and drop the draft before this
                // click lands; keeping focus in the field preserves it.
                onPointerDown={(event) => event.preventDefault()}
                onClick={apply}
                className='cursor-pointer rounded-md px-2 py-0.5 text-caption text-foreground transition-colors hover:text-foreground'
                style={{ background: 'var(--panel-input-bg)' }}
              >
                Apply
              </button>
            </div>
          )
        )}
      </div>
    </Properties.Field>
  );
}
