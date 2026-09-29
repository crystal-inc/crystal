import type { MouseEvent, PointerEvent, ReactNode } from 'react';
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
  readonly title?: string;
  readonly className?: string;
  readonly onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * A field's leading label that is also a button.
 *
 * `idle` and `active` share ONE grid cell and are toggled with `visibility`,
 * so the slot is always as wide as the wider of the two: swapping them on hover
 * never moves the value beside it. Not a tab stop — the field it labels is.
 */
export function LabelSlotButton({
  ariaLabel,
  value,
  idle,
  active,
  pinned = false,
  title,
  className,
  onPointerDown,
  onClick,
}: LabelSlotButtonProps) {
  return (
    <button
      type='button'
      tabIndex={-1}
      aria-label={ariaLabel}
      value={value}
      title={title}
      onPointerDown={onPointerDown}
      onClick={onClick}
      className={cn(
        'group/slot inline-grid shrink-0 select-none place-items-center outline-none',
        className,
      )}
    >
      <span
        aria-hidden='true'
        className={cn(
          'col-start-1 row-start-1 flex items-center',
          pinned ? 'invisible' : 'group-hover/slot:invisible',
        )}
      >
        {idle}
      </span>
      <span
        aria-hidden='true'
        className={cn(
          'col-start-1 row-start-1 flex items-center text-foreground',
          pinned ? 'visible' : 'invisible group-hover/slot:visible',
        )}
      >
        {active}
      </span>
    </button>
  );
}
