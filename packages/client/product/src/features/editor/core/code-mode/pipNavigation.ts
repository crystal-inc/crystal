import type { Point, ViewportState } from '@repo/engine/geometry';
import { isInputOwnedEvent } from '@repo/shared';
import { wheelToViewport } from '@repo/renderer';

interface PipViewport {
  subscribe(listener: () => void): () => void;
  getState(): ViewportState & {
    setViewport(patch: Partial<ViewportState>): void;
  };
}

interface PipSelectionInput {
  select(point: Point, additive: boolean, primary?: boolean): void;
  hover?(point: Point | null, primary?: boolean): void;
  clear(): void;
  cancelClick?(): void;
}

/** Plain left drags belong to the floating window; only a completed click selects. */
export function connectPipNavigation(
  element: HTMLElement,
  viewport: PipViewport,
  selection?: PipSelectionInput,
) {
  let space = false;
  let moving = false;
  let pointer: { x: number; y: number; primary: boolean } | null = null;
  const clearHover = () => selection?.hover?.(null);
  const hover = () => {
    if (!pointer || space || moving || pan || click) return;
    const box = element.getBoundingClientRect();
    selection?.hover?.(
      { x: pointer.x - box.left, y: pointer.y - box.top },
      pointer.primary,
    );
  };
  let click: {
    id: number;
    x: number;
    y: number;
    point: Point;
    additive: boolean;
    primary: boolean;
  } | null = null;
  let pan: {
    id: number;
    button: number;
    startX: number;
    startY: number;
    viewport: ViewportState;
  } | null = null;
  const setSpace = (value: boolean) => {
    space = value;
    if (value) {
      clearHover();
      selection?.cancelClick?.();
    }
    element.style.cursor = value ? 'grab' : 'default';
  };
  const release = (cancel = false) => {
    const previous = pan;
    pan = null;
    if (cancel && previous) viewport.getState().setViewport(previous.viewport);
    if (previous && element.hasPointerCapture?.(previous.id))
      element.releasePointerCapture(previous.id);
    element.style.cursor = space ? 'grab' : 'default';
  };
  const down = (event: PointerEvent) => {
    if (pan) return;
    element.focus({ preventScroll: true });
    click = null;
    moving = false;
    clearHover();
    if (!(event.button === 1 || (event.button === 0 && space))) {
      if (event.button === 0) {
        const box = element.getBoundingClientRect();
        click = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          point: { x: event.clientX - box.left, y: event.clientY - box.top },
          additive: event.shiftKey,
          primary: event.metaKey || event.ctrlKey,
        };
      }
      return;
    }
    const state = viewport.getState();
    selection?.cancelClick?.();
    pan = {
      id: event.pointerId,
      button: event.button,
      startX: event.clientX,
      startY: event.clientY,
      viewport: { x: state.x, y: state.y, scale: state.scale },
    };
    element.setPointerCapture?.(event.pointerId);
    element.style.cursor = 'grabbing';
    event.preventDefault();
    event.stopPropagation();
  };
  const move = (event: PointerEvent) => {
    if (
      click?.id === event.pointerId &&
      Math.hypot(event.clientX - click.x, event.clientY - click.y) > 4
    ) {
      click = null;
      selection?.cancelClick?.();
      moving = true;
      clearHover();
    }
    if (element.contains(event.target instanceof Node ? event.target : null)) {
      pointer = {
        x: event.clientX,
        y: event.clientY,
        primary: event.metaKey || event.ctrlKey,
      };
      hover();
    }
    if (!pan || event.pointerId !== pan.id) return;
    viewport.getState().setViewport({
      x: pan.viewport.x + event.clientX - pan.startX,
      y: pan.viewport.y + event.clientY - pan.startY,
    });
    event.preventDefault();
    event.stopPropagation();
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId === pan?.id) release();
    const completed = click;
    if (moving) {
      moving = false;
      pointer = null;
    }
    if (completed?.id !== event.pointerId) return;
    click = null;
    if (
      Math.hypot(event.clientX - completed.x, event.clientY - completed.y) <= 4
    ) {
      selection?.select(completed.point, completed.additive, completed.primary);
      hover();
    } else selection?.cancelClick?.();
  };
  const cancel = () => {
    selection?.cancelClick?.();
    click = null;
    moving = false;
    pointer = null;
    clearHover();
    release(true);
  };
  const reset = () => {
    setSpace(false);
    cancel();
  };
  const refreshKeyboardHover = (event: KeyboardEvent) => {
    if (!pointer || event.isComposing || isInputOwnedEvent(event)) return;
    pointer.primary = event.metaKey || event.ctrlKey;
    hover();
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key === 'Meta' || event.key === 'Control')
      refreshKeyboardHover(event);
    if (
      event.code === 'Space' &&
      !event.isComposing &&
      !isInputOwnedEvent(event)
    ) {
      setSpace(true);
      if (element.contains(document.activeElement)) event.preventDefault();
    }
    if (event.key === 'Escape' && element.contains(document.activeElement)) {
      reset();
      selection?.clear();
      event.preventDefault();
    }
  };
  const keyup = (event: KeyboardEvent) => {
    if (event.code === 'Space') {
      setSpace(false);
      if (pan) element.style.cursor = 'grabbing';
    }
    if (
      event.key === 'Meta' ||
      event.key === 'Control' ||
      event.code === 'Space'
    )
      refreshKeyboardHover(event);
  };
  const hidden = () => {
    if (document.hidden) reset();
  };
  const leave = () => {
    pointer = null;
    clearHover();
  };
  const focusout = () => {
    setSpace(false);
    cancel();
  };
  const mouse = (event: MouseEvent) => {
    if (pan || event.button === 1) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const wheel = (event: WheelEvent) => {
    selection?.cancelClick?.();
    click = null;
    if (pan) return;
    event.preventDefault();
    event.stopPropagation();
    const box = element.getBoundingClientRect();
    viewport.getState().setViewport(
      wheelToViewport(
        viewport.getState(),
        {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          zoom: event.ctrlKey || event.metaKey,
          horizontal: event.shiftKey,
        },
        { x: event.clientX - box.left, y: event.clientY - box.top },
      ),
    );
  };
  setSpace(false);
  const stopViewport = viewport.subscribe(hover);
  element.addEventListener('pointerdown', down);
  element.addEventListener('mousedown', mouse, true);
  element.addEventListener('auxclick', mouse);
  element.addEventListener('wheel', wheel, { passive: false });
  element.addEventListener('focusout', focusout);
  element.addEventListener('pointerleave', leave);
  element.addEventListener('lostpointercapture', cancel);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', reset);
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  document.addEventListener('visibilitychange', hidden);
  return {
    canMoveWindow: (event: { button?: number }) =>
      event.button !== 1 && !space && !pan,
    dispose() {
      reset();
      stopViewport();
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('mousedown', mouse, true);
      element.removeEventListener('auxclick', mouse);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('focusout', focusout);
      element.removeEventListener('pointerleave', leave);
      element.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      document.removeEventListener('visibilitychange', hidden);
    },
  };
}
