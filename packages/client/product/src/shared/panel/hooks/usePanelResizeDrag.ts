import { useCallback, useRef, type PointerEvent } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { holdDragCursor } from '@repo/ui-kit/overlays';
import { usePanelContext } from '../context/PanelContext';
import { panelAxis, panelGrowsPositive } from '../geometry';

interface DragState {
  /** Pointer position on the panel's own axis at pointerdown. */
  startPosition: number;
  startSize: number;
}

interface PanelResizeDragBindings {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: PointerEvent<HTMLElement>) => void;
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
  const releaseCursorRef = useRef<(() => void) | null>(null);

  const axis = panelAxis(state.side);

  useMountEffect(() => () => {
    const wasDragging = dragRef.current !== null;
    dragRef.current = null;
    if (wasDragging) actions.endResize?.();
    document.body.style.userSelect = '';
    releaseCursorRef.current?.();
    releaseCursorRef.current = null;
  });

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      e.preventDefault();
      // Before the origin is recorded, so a provider that measures on
      // `beginResize` measures the layout the gesture STARTS from.
      actions.beginResize?.();
      dragRef.current = {
        startPosition: axis === 'x' ? e.clientX : e.clientY,
        startSize: state.size,
      };
      let captured = false;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        captured = true;
      } catch {
        // setPointerCapture is a no-op / unimplemented in some environments.
      }
      // `user-select` on <body> is inherited too, but measurably free in both
      // engines — it is the CURSOR that was costing a ~280ms style recalc of the
      // whole document in WebKit. That one moves to a single overlay node.
      document.body.style.userSelect = 'none';
      // Only with capture: the overlay is hit-tested (it has to be, or it would
      // supply no cursor), so without capture it would swallow the very moves
      // this drag runs on. Uncaptured drags keep the plain, un-styled cursor
      // rather than losing the gesture.
      if (captured) {
        releaseCursorRef.current = holdDragCursor(
          axis === 'x' ? 'col-resize' : 'row-resize',
        );
      }
    },
    [actions, axis, state.size],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = (axis === 'x' ? e.clientX : e.clientY) - drag.startPosition;
      const signed = panelGrowsPositive(state.side) ? delta : -delta;
      actions.resize(drag.startSize + signed);
    },
    [axis, state.side, actions],
  );

  const endDrag = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (!dragRef.current) return;
      dragRef.current = null;
      actions.endResize?.();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore — capture was never established.
      }
      document.body.style.userSelect = '';
      // Idempotent, and reached on both pointerup and pointercancel — the layer
      // covers the whole viewport, so failing to remove it would leave the app
      // unclickable, which is a worse failure than the stall this fixes.
      releaseCursorRef.current?.();
      releaseCursorRef.current = null;
    },
    [actions],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  };
}
