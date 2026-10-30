import { useCallback, useRef, type PointerEvent } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { holdDragCursor } from '@repo/ui-kit/overlays';
import { usePanelContext } from '../context/PanelContext';
import { panelAxis, panelGrowsPositive } from '../geometry';

interface DragState {
  /** Pointer position on the panel's own axis at pointerdown. */
  startPosition: number;
  startSize: number;
  pointerId: number;
  release: () => void;
}

interface PanelResizeDragBindings {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (e: PointerEvent<HTMLElement>) => void;
}

/**
 * Pointer-drag logic for a panel resize handle. Tracks the delta along the
 * panel's own axis from pointerdown and feeds it to `actions.resize`, with the
 * sign chosen by the side the panel is anchored to (a left or top panel grows
 * when dragged away from its anchor; a right or bottom one grows when dragged
 * toward it). Clamping lives in the provider's resize action.
 *
 * The handlers are rebound on every render, so they always close over the
 * latest `state` — no refs needed. The in-flight drag origin (start position +
 * size) is the one piece of mutable, non-render state, held in `dragRef`.
 *
 * The gesture is BRACKETED: `actions.beginResize` fires once at pointerdown and
 * `actions.endResize` once when the pointer is released or the gesture is
 * cancelled, so a provider whose range depends on the layout can freeze that
 * range for the drag instead of re-deriving it from a layout the drag is
 * changing. Everything between the two is arithmetic on the frozen origin.
 */
export function usePanelResizeDrag(): PanelResizeDragBindings {
  const { state, actions } = usePanelContext();
  const dragRef = useRef<DragState | null>(null);

  const axis = panelAxis(state.side);

  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    // Releasing capture can synchronously report lostpointercapture.
    dragRef.current = null;
    drag.release();
  }, []);

  useMountEffect(() => finishDrag);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (dragRef.current) return;
      e.preventDefault();
      // Measure the range before taking the gesture's origin.
      actions.beginResize?.();
      const target = e.currentTarget;
      const pointerId = e.pointerId;
      const previousUserSelect = document.body.style.userSelect;
      let releaseCursor: (() => void) | undefined;
      dragRef.current = {
        startPosition: axis === 'x' ? e.clientX : e.clientY,
        startSize: state.size,
        pointerId,
        release: () => {
          window.removeEventListener('blur', finishDrag);
          releaseCursor?.();
          document.body.style.userSelect = previousUserSelect;
          try {
            if (target.hasPointerCapture(pointerId)) {
              target.releasePointerCapture(pointerId);
            }
          } catch {
            // Capture may already be gone, or unsupported.
          }
          // Release the blocking layer even if the owner's persistence fails.
          actions.endResize?.();
        },
      };
      window.addEventListener('blur', finishDrag);
      document.body.style.userSelect = 'none';
      try {
        target.setPointerCapture(pointerId);
        // This hit-tested layer supplies the cursor without restyling the page.
        // It is safe only while this handle owns pointer capture.
        releaseCursor = holdDragCursor(
          axis === 'x' ? 'col-resize' : 'row-resize',
        );
      } catch {
        // Uncaptured drags keep the plain cursor, so no layer swallows moves.
      }
    },
    [actions, axis, state.size, finishDrag],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const delta = (axis === 'x' ? e.clientX : e.clientY) - drag.startPosition;
      const signed = panelGrowsPositive(state.side) ? delta : -delta;
      actions.resize(drag.startSize + signed);
    },
    [axis, state.side, actions],
  );

  const endDrag = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (dragRef.current?.pointerId === e.pointerId) finishDrag();
    },
    [finishDrag],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag,
  };
}
