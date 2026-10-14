import type { PickedElement } from '@repo/web-capture/bridge/protocol';
import { Copy, Plus, X } from '@repo/ui-kit/icons';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from '@/features/editor/templates/primary/topBarStyles';

const BUTTON_CLASS_NAME = `${TOP_BAR_TEXT_BUTTON_CLASS_NAME} disabled:pointer-events-none disabled:opacity-35`;

/**
 * The picked element and what can be done with it. Its own row under the
 * address bar: a DOM element over the native page would hide the whole page.
 */
export function BrowserPickerBar({
  selection,
  busy,
  onInsert,
  onCopy,
  onClear,
}: {
  selection: PickedElement;
  busy: boolean;
  onInsert: () => void;
  onCopy: () => void;
  /** Drop the picked element; absent when the session cannot. */
  onClear?: () => void;
}) {
  return (
    <div
      role='toolbar'
      aria-label='Selected element'
      className='flex h-9 shrink-0 items-center gap-2 border-b border-border/60 px-3'
    >
      <p className='min-w-0 flex-1 truncate text-caption text-foreground-secondary'>
        <span className='font-medium text-foreground'>{selection.tag}</span>
        {' · '}
        {selection.name}
      </p>
      <button
        type='button'
        disabled={busy}
        onClick={onInsert}
        className={BUTTON_CLASS_NAME}
      >
        <Plus size={14} aria-hidden='true' className='mr-1.5' />
        Insert
      </button>
      <button
        type='button'
        disabled={busy}
        onClick={onCopy}
        className={BUTTON_CLASS_NAME}
      >
        <Copy size={14} aria-hidden='true' className='mr-1.5' />
        Copy
      </button>
      {onClear ? (
        <button
          type='button'
          aria-label='Clear selection'
          title='Clear selection'
          onClick={onClear}
          className={BUTTON_CLASS_NAME}
        >
          <X size={14} aria-hidden='true' />
        </button>
      ) : null}
    </div>
  );
}
