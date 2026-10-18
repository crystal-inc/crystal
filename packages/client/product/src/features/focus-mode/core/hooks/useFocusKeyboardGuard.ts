import { useCallback } from 'react';
import { useWindowEvent } from '@repo/shared/react';

/** Canvas navigation keeps working while Focus is open. */
function isCanvasNavigation(event: KeyboardEvent): boolean {
  if (event.key === ' ') return true;
  return (
    (event.metaKey || event.ctrlKey) &&
    (event.key === '=' ||
      event.key === '+' ||
      event.key === '-' ||
      event.key === '0')
  );
}

/** Typing targets and open menus keep every key, Escape included (it closes them). */
function ownsEscape(target: Element): boolean {
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return (
    target.closest(
      'input, textarea, select, [role="menu"], [role="listbox"]',
    ) !== null
  );
}

/** The Focus bar's own controls keep their keys, except Escape, which exits. */
function ownsKeys(target: Element): boolean {
  return (
    ownsEscape(target) ||
    target.closest('[role="toolbar"][aria-label="Focus"]') !== null
  );
}

/**
 * While Focus is open, editor shortcuts are suspended: a capture listener on
 * `window` runs before the renderer's `KeyboardEmitter` and the product's
 * shortcut hooks (all bubble-phase on `window`) and stops the key there.
 * Escape exits — unless it belongs to an input being typed in or an open menu.
 * Typing, the Focus bar's controls and canvas navigation (Space, Cmd/Ctrl +
 * `=` `+` `-` `0`) pass through. Keys typed
 * inside the twin never reach this window at all — the twin forwards Escape.
 */
export function useFocusKeyboardGuard(
  active: boolean,
  onExit: () => void,
): void {
  const handler = useCallback(
    (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && ownsEscape(target)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onExit();
        return;
      }
      if ((target && ownsKeys(target)) || isCanvasNavigation(event)) return;
      event.stopImmediatePropagation();
    },
    [onExit],
  );
  useWindowEvent('keydown', handler, active, true);
}
