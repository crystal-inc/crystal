import { useCallback } from 'react';
import { isInputOwnedEvent } from '../dom/inputOwnership';
import { useKeyDown } from './useKeyDown';

/**
 * An active editor claims resolved actions before window-level shortcuts.
 * Native inputs and IME keep their keys; unmatched keys pass through.
 */
export function useOwnedKeyDown(
  resolveAction: (event: KeyboardEvent) => (() => void) | null,
  enabled = true,
): void {
  useKeyDown(
    useCallback(
      (event: KeyboardEvent) => {
        if (event.isComposing || isInputOwnedEvent(event)) return;
        const action = resolveAction(event);
        if (!action) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        action();
      },
      [resolveAction],
    ),
    enabled,
    true,
  );
}
