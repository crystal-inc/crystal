import { useEffect, useRef } from 'react';
import { MAX_OFFSCREEN_RATIO } from '../constants';
import { clampOffscreen } from './clampOffscreen';

export interface UseDragBoundsOptions {
  targetRef: React.RefObject<HTMLElement | null>;
  /** CSS selector for the drag handle inside the target (e.g. a header). */
  handleSelector: string;
  ratio?: number;
  /** Only wire listeners + clamp while the target is mounted/visible. */
  active: boolean;
}

/**
 * Drag-to-move a free-floating element from a handle, clamped so it can never
 * be lost off-screen (`clampOffscreen`). Re-clamps on window resize and when
 * `active` flips true (re-open / show), so a modal dragged to an edge — or a
 * shrunk viewport — pulls the element back into view. Writes `style.left/top`
 * imperatively (no React re-render).
 */
export function useDragBounds({
  targetRef,
  handleSelector,
  ratio = MAX_OFFSCREEN_RATIO,
  active,
}: UseDragBoundsOptions): void {
  const drag = useRef<{
    px: number;
    py: number;
    startLeft: number;
    startTop: number;
  } | null>(null);

  useEffect(() => {
    const el = targetRef.current;
    if (!el || !active) return;

    // Read the inline position, falling back to the measured rect ONLY when the
    // style is unset (NaN) — a legitimate `left: 0` must not fall through.
    const currentLeft = () => {
      const n = parseFloat(el.style.left);
      return Number.isNaN(n) ? el.getBoundingClientRect().left : n;
    };
    const currentTop = () => {
      const n = parseFloat(el.style.top);
      return Number.isNaN(n) ? el.getBoundingClientRect().top : n;
    };

    const apply = (left: number, top: number) => {
      const rect = el.getBoundingClientRect();
      const clamped = clampOffscreen({
        left,
        top,
        width: rect.width,
        height: rect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        ratio,
      });
      el.style.left = `${clamped.left}px`;
      el.style.top = `${clamped.top}px`;
    };

    const reclamp = () => apply(currentLeft(), currentTop());

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(handleSelector)) return;
      if (target.closest('button, input, select, textarea, a')) return;
      e.preventDefault();
      drag.current = {
        px: e.clientX,
        py: e.clientY,
        startLeft: currentLeft(),
        startTop: currentTop(),
      };
      el.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!drag.current) return;
      apply(
        drag.current.startLeft + (e.clientX - drag.current.px),
        drag.current.startTop + (e.clientY - drag.current.py),
      );
    };

    const onPointerUp = () => {
      drag.current = null;
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp); // end a drag interrupted by touch / lost capture
    window.addEventListener('resize', reclamp);
    reclamp(); // clamp on show (synchronous — no unclamped first frame)

    // Re-clamp when the element's OWN size changes (collapse/expand, content
    // growth, …) — a smaller element at a dragged-to-the-edge position can fall
    // fully off-screen, so its new size has to be re-evaluated against the
    // viewport. Guarded for environments without ResizeObserver (jsdom, which
    // has no layout anyway).
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(reclamp)
        : null;
    resizeObserver?.observe(el);

    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', reclamp);
      resizeObserver?.disconnect();
    };
  }, [targetRef, handleSelector, ratio, active]);
}
