import { useState, useLayoutEffect, useCallback, useRef } from 'react';

interface AnchorPoint {
  x: number;
  y: number;
}

interface AnchorPosition {
  left: number;
  top: number;
}

/**
 * Positions a floating element at an anchor point, flipping and clamping to stay within the viewport.
 *
 * Returns a callback ref to attach to the floating element and the computed `{ left, top }`.
 * Position is `null` on first render (element hidden via `visibility: hidden` until measured).
 *
 * Pass `extraRef` to also assign the element to another ref (e.g., for click-outside detection).
 */
export function useAnchorPosition(
  anchor: AnchorPoint | undefined,
  active: boolean,
  extraRef?: React.RefObject<HTMLDivElement | null>,
) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<AnchorPosition | null>(null);

  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      elRef.current = el;
      if (extraRef) (extraRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    },
    [extraRef],
  );

  useLayoutEffect(() => {
    if (!anchor || !active || !elRef.current) {
      setPos(null);
      return;
    }

    const rect = elRef.current.getBoundingClientRect();
    const pad = 8;

    let left = anchor.x;
    let top = anchor.y;

    // Flip horizontally if overflows right
    if (left + rect.width + pad > window.innerWidth) {
      left = anchor.x - rect.width;
    }
    // Flip vertically if overflows bottom
    if (top + rect.height + pad > window.innerHeight) {
      top = anchor.y - rect.height;
    }

    // Clamp to viewport
    left = Math.max(pad, Math.min(left, window.innerWidth - rect.width - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - rect.height - pad));

    setPos({ left, top });
  }, [anchor?.x, anchor?.y, active]);

  return { ref, pos };
}
