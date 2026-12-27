import { useRef, type MouseEvent } from 'react';
import { useMountEffect } from '@repo/shared/react';

/** Long enough for the second press of a double-click, short enough that a click still answers. */
const DOUBLE_CLICK_WAIT_MS = 250;

/**
 * For a control that does one thing on a click and another on a double-click, where doing the
 * first on the way to the second would show. The click waits to see that no second one follows;
 * a press from the keyboard has nothing to wait for.
 */
export function useClickOrDoubleClick({
  onClick,
  onDoubleClick,
}: {
  onClick: () => void;
  onDoubleClick: () => void;
}) {
  const timer = useRef<number | undefined>(undefined);
  useMountEffect(() => () => window.clearTimeout(timer.current));
  return {
    onClick: (event: MouseEvent) => {
      if (event.detail === 0) return onClick();
      window.clearTimeout(timer.current);
      if (event.detail === 1)
        timer.current = window.setTimeout(onClick, DOUBLE_CLICK_WAIT_MS);
    },
    onDoubleClick: () => {
      window.clearTimeout(timer.current);
      onDoubleClick();
    },
  };
}
