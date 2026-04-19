import { useLayoutEffect, useRef, useCallback } from 'react';

interface AnchorPoint {
  x: number;
  y: number;
}

/**
 * Positions a floating element at an anchor point, flipping and clamping to stay within the viewport.
 *
 * Applies `left`, `top`, and `visibility` styles imperatively — no setState, no re-render loops.
 * Returns a callback ref to attach to the floating element.
 *
 * Pass `extraRef` to also assign the element to another ref (e.g., for click-outside detection).
 */
export function useAnchorPosition(
  anchor: AnchorPoint | undefined,
  active: boolean,
  extraRef?: React.RefObject<HTMLDivElement | null>,
) {
  const elRef = useRef<HTMLDivElement | null>(null);

  const applyPosition = useCallback(() => {
    const el = elRef.current;
    if (!el || !anchor || !active) return;

    const rect = el.getBoundingClientRect();
    const pad = 8;

    let left = anchor.x;
    let top = anchor.y;

    if (left + rect.width + pad > window.innerWidth) {
      left = anchor.x - rect.width;
    }
    if (top + rect.height + pad > window.innerHeight) {
      top = anchor.y - rect.height;
    }

    left = Math.max(pad, Math.min(left, window.innerWidth - rect.width - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - rect.height - pad));

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = 'visible';
  }, [anchor?.x, anchor?.y, active]);

  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      elRef.current = el;
      if (extraRef) (extraRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
      if (el) applyPosition();
    },
    [applyPosition, extraRef],
  );

  // Re-apply if anchor changes after mount
  useLayoutEffect(() => {
    applyPosition();
  }, [applyPosition]);

  return ref;
}
