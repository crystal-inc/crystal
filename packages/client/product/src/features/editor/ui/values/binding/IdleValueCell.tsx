import type { ReactNode } from 'react';
import { useInputContext } from '@repo/ui-kit/inputs/Input';
import { cn } from '@repo/ui-kit/utils/cn';

/** Hides the value cell's input text while the overlay stands in for it. */
export const IDLE_VALUE_HIDDEN_CLASS = '[&_input]:opacity-0';

export interface IdleValueCellProps {
  /** Drawn over the idle value (the bound Token's pill); null draws nothing. */
  readonly overlay: ReactNode;
  /** The caller's own editing state, for a value cell the Input compound does not own. */
  readonly editing?: boolean;
  /**
   * Drawn at the cell's left edge (the field's Token trigger). It reserves no
   * width: the value is right-aligned, so the left edge is empty space.
   */
  readonly leading?: ReactNode;
  /** Carries the cell's minimum width (`min-w-0`, `min-w-8`). */
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * A field's value cell with an optional overlay over its idle value. While the
 * overlay shows, the value's text is transparent but stays in the DOM for
 * readers; editing or scrubbing drops the overlay and the number shows again.
 * Must sit inside `Input.Provider`.
 */
export function IdleValueCell({
  overlay,
  editing = false,
  leading,
  className,
  children,
}: IdleValueCellProps) {
  const { state } = useInputContext();
  const showOverlay =
    overlay !== null &&
    overlay !== undefined &&
    overlay !== false &&
    !editing &&
    !state.editing &&
    !state.scrubbing;
  return (
    <div
      className={cn(
        'relative flex flex-1 items-center',
        showOverlay && IDLE_VALUE_HIDDEN_CLASS,
        className,
      )}
    >
      {leading}
      {children}
      {showOverlay ? (
        <span className='pointer-events-none absolute inset-0 flex items-center justify-end [&>*]:pointer-events-auto'>
          {overlay}
        </span>
      ) : null}
    </div>
  );
}
