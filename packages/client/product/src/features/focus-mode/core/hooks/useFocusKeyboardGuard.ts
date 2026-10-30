import { useCallback } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { FOCUS_SHORTCUT } from '@/features/editor/core/constants';
import {
  matchesShortcut,
  type KeyLike as FullKeyLike,
} from '@/shared/utils/keyboard';

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey'>;

/**
 * Keys that keep their editor-wide meaning while Focus is open, wherever focus
 * is: canvas zoom (Cmd/Ctrl + `=` `+` `-` `0`) and the dev devtools toggle
 * (Cmd/Ctrl + Shift + P).
 */
export function isFocusGlobalKey(event: KeyLike): boolean {
  if (!(event.metaKey || event.ctrlKey)) return false;
  if (event.shiftKey && event.key.toLowerCase() === 'p') return true;
  return (
    event.key === '=' ||
    event.key === '+' ||
    event.key === '-' ||
    event.key === '0'
  );
}

/** The Focus toggle (Shift+F): opens Focus on the canvas, leaves it inside. */
export function isFocusToggleKey(event: FullKeyLike): boolean {
  return matchesShortcut(event, FOCUS_SHORTCUT);
}

/** Typing targets and open menus keep every key, Escape included (it closes them). */
function ownsEscape(target: Element): boolean {
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return (
    target.closest(
      'input, textarea, select, [role="menu"], [role="listbox"], [role="separator"][aria-valuenow]',
    ) !== null
  );
}

/** The Focus bar, whose root stops every key its controls receive (see FocusBar.Root). */
function inFocusBar(target: Element): boolean {
  return target.closest('[role="toolbar"][aria-label="Focus"]') !== null;
}

/**
 * While Focus is open, editor shortcuts are suspended: a capture listener on
 * `window` runs before the renderer's `KeyboardEmitter` and the product's
 * shortcut hooks (all bubble-phase on `window`) and stops the key there.
 *
 * - Escape and the Focus toggle (Shift+F) exit — unless the key belongs to an
 *   input being typed in or an open menu.
 * - Inputs and open menus keep their keys (editor shortcuts skip inputs).
 * - Keys aimed at the Focus bar reach its controls; the bar's root stops them
 *   from bubbling further, so Backspace on a focused bar button deletes nothing.
 * - Space (canvas pan-hold), {@link isFocusGlobalKey} and a bare Meta /
 *   Control press pass through — the last is the select modifier, which
 *   Focus's inspect mode reads on this window.
 *
 * Keys typed inside the twin never reach this window at all — the twin
 * forwards Escape and Shift+F.
 */
export function useFocusKeyboardGuard(
  active: boolean,
  onExit: () => void,
): void {
  const handler = useCallback(
    (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && ownsEscape(target)) return;
      if (
        event.key === 'Escape' ||
        (isFocusToggleKey(event) && !event.repeat)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        onExit();
        return;
      }
      if (target && inFocusBar(target)) return;
      if (
        event.key === ' ' ||
        event.key === 'Meta' ||
        event.key === 'Control' ||
        isFocusGlobalKey(event)
      )
        return;
      event.stopImmediatePropagation();
    },
    [onExit],
  );
  useWindowEvent('keydown', handler, active, true);
}
