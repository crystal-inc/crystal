import { useCallback, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';

const DOUBLE_CLICK_WINDOW_MS = 500;

/** Delay a single-click action just long enough to let a double click win. */
export function useSingleOrDoubleClick(
  onSingle: () => void,
  onDouble: () => void,
  ignoreSingle?: () => boolean,
) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useMountEffect(() => clearTimer);

  const onClick = useCallback(() => {
    clearTimer();
    if (ignoreSingle?.()) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      onSingle();
    }, DOUBLE_CLICK_WINDOW_MS);
  }, [clearTimer, ignoreSingle, onSingle]);

  const onDoubleClick = useCallback(() => {
    clearTimer();
    onDouble();
  }, [clearTimer, onDouble]);

  return { onClick, onDoubleClick };
}
