import { useCallback, useRef } from 'react';

/**
 * Focus an element one frame after it mounts — and select its contents when it
 * is a text field. Attach the returned callback ref to the element.
 *
 * Use this instead of `autoFocus` for anything an overlay reveals: a rename
 * input opened from a context menu, a field revealed by a popover action, and
 * so on. `autoFocus` focuses DURING mount, which loses a race against the
 * overlay restoring focus as it closes — the restore lands after the input
 * mounted, pulls focus back to whatever was focused before the menu opened,
 * and the resulting blur commits and closes the editor before the user can
 * type a character. Deferring by a frame puts this focus last.
 *
 * The race is invisible whenever nothing was focused before the overlay
 * opened, so a component built on `autoFocus` can look fine and still break
 * for a user who clicked something first.
 */
export function useDeferredAutoFocus<T extends HTMLElement>() {
  const frameRef = useRef<number | null>(null);

  return useCallback((node: T | null) => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    if (!node) {
      frameRef.current = null;
      return;
    }

    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      // Something already put the caret here — don't yank the selection out
      // from under a user who is mid-keystroke.
      if (document.activeElement === node) return;
      node.focus();
      if (node instanceof HTMLInputElement) node.select();
    });
  }, []);
}
