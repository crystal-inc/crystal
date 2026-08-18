import { useCallback, useRef, type PointerEvent } from 'react';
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
 */
export function usePanelResizeDrag(): PanelResizeDragBindings {
  const { state, actions } = usePanelContext();
  const dragRef = useRef<DragState | null>(null);

  const axis = panelAxis(state.side);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      e.preventDefault();
      // Measured, not remembered. A region that fits its content is SHORTER
      // than the size it stores, and starting from the stored number would make
      // the first pixels of the drag close that gap invisibly — the handle
      // would sit still while the pointer moved, which reads as broken.
      //
      // `offsetParent` is the region itself: the handle is absolute and the
      // region is the `relative` ancestor it is positioned against. Layout-less
      // environments report 0, which falls back to the stored size.
      const region = e.currentTarget.offsetParent as HTMLElement | null;
      const rendered = axis === 'x' ? region?.offsetWidth : region?.offsetHeight;
      dragRef.current = {
        startPosition: axis === 'x' ? e.clientX : e.clientY,
        startSize: rendered || state.size,
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // setPointerCapture is a no-op / unimplemented in some environments.
      }
      document.body.style.userSelect = 'none';
      document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize';
    },
    [axis, state.size],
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

  const endDrag = useCallback((e: PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore — capture was never established.
    }
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  };
}
