import { useRef, useCallback } from 'react';

const LONG_PRESS_MS = 300;

/** Detects long-press (300ms) vs click. Returns handlers and a ref indicating if long-press occurred. */
export function useLongPress(onLongPress: () => void) {
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const didLongPress = useRef(false);

  const handleMouseDown = useCallback(() => {
    didLongPress.current = false;
    longPressTimer.current = setTimeout(() => {
      didLongPress.current = true;
      onLongPress();
    }, LONG_PRESS_MS);
  }, [onLongPress]);

  const handleMouseUp = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  return { handleMouseDown, handleMouseUp, didLongPress };
}
