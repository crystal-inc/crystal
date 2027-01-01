import { useCallback, type FocusEvent } from 'react';

/**
 * The ways out of an open menu: a press outside it, focus leaving it, and
 * Escape, which gives focus back to the button that opened it. They go on the
 * element holding both the button (`aria-expanded`) and the panel, which
 * carries `data-open` while the menu is open. `close` keeps its identity.
 */
export function useDismiss(close: () => void) {
  const connect = useCallback(
    (root: HTMLElement | null) => {
      if (!root) return;
      const onPointerDown = (event: PointerEvent) => {
        if (!root.contains(event.target as Node) && root.dataset.open) close();
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !root.dataset.open) return;
        if (!root.contains(document.activeElement)) return;
        close();
        root.querySelector<HTMLElement>('[aria-expanded]')?.focus();
      };
      document.addEventListener('pointerdown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      };
    },
    [close],
  );

  const onBlur = (event: FocusEvent<HTMLElement>) => {
    const root = event.currentTarget;
    if (root.dataset.open && !root.contains(event.relatedTarget)) close();
  };

  return { connect, onBlur };
}
