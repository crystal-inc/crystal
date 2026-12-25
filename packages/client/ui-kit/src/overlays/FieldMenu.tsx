import { type JSX, type ReactNode } from 'react';
import { cn } from '../utils/cn';
import { type Placement } from './floating';
import './FieldMenu.css';

/** A `menuRowClassName` row on a `FieldMenu`: the field's text size and height. */
export const FIELD_MENU_ROW_CLASS_NAME =
  'field-menu-row gap-1.5 leading-4 aria-selected:text-foreground';

/** Which side of its field a menu is on, for the field's `data-menu-side`. */
export function menuSide(placement: Placement): 'top' | 'bottom' {
  return placement.startsWith('top') ? 'top' : 'bottom';
}

/**
 * The choices of a field, drawn out of the field itself: the same fill and
 * edge, as wide, and joined to it. What opens from anything but a field stands
 * on a `MenuCard`.
 *
 * Position it with `overlayMiddleware({ attached: true, applySize: fieldMenuSize() })`,
 * directly inside the element the overlay engine moves, and give the trigger
 * `data-menu-side`, which straightens the field's corners where the two meet.
 */
export function FieldMenu({
  placement,
  className,
  children,
}: {
  /** Where the overlay engine put it. */
  placement: Placement;
  /** For the list inside, which scrolls. */
  className?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div
      className='field-menu'
      data-side={menuSide(placement)}
      data-align={placement.endsWith('end') ? 'end' : 'start'}
    >
      <div
        className={cn(
          'flex min-h-0 flex-col gap-px overflow-y-auto p-[3px]',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
