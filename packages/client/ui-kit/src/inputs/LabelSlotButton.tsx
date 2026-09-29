import type { MouseEvent, PointerEvent, ReactNode, Ref } from 'react';
import { cn } from '../utils/cn';

export interface LabelSlotButtonProps {
  /** Names the property the slot acts on, not the glyph it shows. */
  readonly ariaLabel: string;
  /** Machine-readable state, published as the button's `value`. */
  readonly value?: string;
  /** What the slot shows at rest — a field label, an icon. */
  readonly idle: ReactNode;
  /** What the slot shows under the pointer, and permanently when `pinned`. */
  readonly active: ReactNode;
  readonly pinned?: boolean;
  /**
   * A tab stop of its own. Off by default: a slot labelling a field leaves the
   * keyboard to that field. On when the slot is the only keyboard route to
   * what it opens (e.g. beside a select or toggle group).
   */
  readonly focusable?: boolean;
  readonly title?: string;
  readonly className?: string;
  /** The slot's button, e.g. for a popover it opened to return focus to. */
  readonly ref?: Ref<HTMLButtonElement>;
  readonly onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * A field's leading label that is also a button.
 *
 * `idle` and `active` share ONE grid cell and are toggled with `visibility`,
 * so the slot is always as wide as the wider of the two: swapping them on hover
 * never moves the value beside it. Not a tab stop unless `focusable` — by
 * default the field it labels is; keyboard focus swaps the cell like hover.
 */
export function LabelSlotButton({
  ariaLabel,
  value,
  idle,
  active,
  pinned = false,
  focusable = false,
  title,
  className,
  ref,
  onPointerDown,
  onClick,
}: LabelSlotButtonProps) {
  return (
    <button
      ref={ref}
      type='button'
      tabIndex={focusable ? undefined : -1}
      aria-label={ariaLabel}
      value={value}
      title={title}
      onPointerDown={onPointerDown}
      onClick={onClick}
      className={cn(
        'group/slot inline-grid shrink-0 select-none place-items-center rounded-sm outline-none',
        focusable && 'focus-visible:ring-2 focus-visible:ring-primary/30',
        className,
      )}
    >
      <span
        aria-hidden='true'
        className={cn(
          'col-start-1 row-start-1 flex items-center',
          pinned ? 'invisible' : 'group-hover/slot:invisible group-focus-visible/slot:invisible',
        )}
      >
        {idle}
      </span>
      <span
        aria-hidden='true'
        className={cn(
          'col-start-1 row-start-1 flex items-center text-foreground',
          pinned ? 'visible' : 'invisible group-hover/slot:visible group-focus-visible/slot:visible',
        )}
      >
        {active}
      </span>
    </button>
  );
}
