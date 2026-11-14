import type { Point, ViewportState } from '@repo/engine/geometry';
import { isInputOwnedEvent } from '@repo/shared';
import { wheelToViewport } from '@repo/renderer';

interface PipViewport {
  getState(): ViewportState & {
    setViewport(patch: Partial<ViewportState>): void;
  };
}

const CLICK_TOLERANCE = 4;

/** A completed click swaps screens. Dragging the window and panning never swap. */
export function connectPipNavigation(
  element: HTMLElement,
  viewport: PipViewport,
  {
    pan: canPan = true,
    transform,
  }: {
    pan?: boolean;
    transform?: () => { scale: number; offsetX: number; offsetY: number };
  } = {},
) {
  const readTransform = () => {
    const value = transform?.() ?? { scale: 1, offsetX: 0, offsetY: 0 };
    return { ...value, scale: value.scale > 0 ? value.scale : 1 };
  };
  const toViewport = (point: Point) => {
    const { scale, offsetX, offsetY } = readTransform();
    return { x: (point.x - offsetX) / scale, y: (point.y - offsetY) / scale };
  };
  let space = false;
  let activationBlocked = false;
  let windowDragOrigin: Point | null = null;
  let press: (Point & { id: number }) | null = null;
  let pan: {
    id: number;
    button: number;
    startX: number;
    startY: number;
    viewport: ViewportState;
    displayScale: number;
  } | null = null;
  const setSpace = (value: boolean) => {
    space = value;
    if (value) activationBlocked = true;
    element.style.cursor = value && canPan ? 'grab' : 'default';
  };
  const release = (cancel = false) => {
    const previous = pan;
    pan = null;
    if (cancel && previous) viewport.getState().setViewport(previous.viewport);
    if (previous && element.hasPointerCapture?.(previous.id))
      element.releasePointerCapture(previous.id);
    element.style.cursor = space && canPan ? 'grab' : 'default';
  };
  const down = (event: PointerEvent) => {
    if (pan) return;
    element.focus({ preventScroll: true });
    activationBlocked = false;
    press = null;
    if (!(event.button === 1 || (event.button === 0 && space))) {
      if (event.button === 0)
        press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }
    activationBlocked = true;
    if (!canPan) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const state = viewport.getState();
    pan = {
      id: event.pointerId,
      button: event.button,
      startX: event.clientX,
      startY: event.clientY,
      viewport: { x: state.x, y: state.y, scale: state.scale },
      displayScale: readTransform().scale,
    };
    element.setPointerCapture?.(event.pointerId);
    element.style.cursor = 'grabbing';
    event.preventDefault();
    event.stopPropagation();
  };
  const move = (event: PointerEvent) => {
    if (
      press?.id === event.pointerId &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) >
        CLICK_TOLERANCE
    ) {
      press = null;
      activationBlocked = true;
    }
    if (!pan || event.pointerId !== pan.id) return;
    viewport.getState().setViewport({
      x: pan.viewport.x + (event.clientX - pan.startX) / pan.displayScale,
      y: pan.viewport.y + (event.clientY - pan.startY) / pan.displayScale,
    });
    event.preventDefault();
    event.stopPropagation();
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId === pan?.id) release();
    if (!press || press.id !== event.pointerId) return;
    if (
      Math.hypot(event.clientX - press.x, event.clientY - press.y) >
      CLICK_TOLERANCE
    )
      activationBlocked = true;
    press = null;
  };
  const cancel = () => {
    activationBlocked = true;
    windowDragOrigin = null;
    press = null;
    release(true);
  };
  const lostCapture = () => {
    // Pointerup releases capture before click; only an unfinished gesture cancels.
    if (press || pan) cancel();
  };
  const reset = () => {
    setSpace(false);
    cancel();
  };
  const keydown = (event: KeyboardEvent) => {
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
      event.preventDefault();
    }
  };
  const keyup = (event: KeyboardEvent) => {
    if (event.code === 'Space') {
      // Space navigates the canvas; suppress its native button click on keyup.
      if (element.contains(document.activeElement)) event.preventDefault();
      setSpace(false);
      if (pan) element.style.cursor = 'grabbing';
    }
  };
  const hidden = () => {
    if (document.hidden) reset();
  };
  const focusout = () => {
    setSpace(false);
    cancel();
  };
  const mouse = (event: MouseEvent) => {
    // Preserve pointerdown focus: WebKit otherwise blurs buttons on mousedown.
    if (event.button === 0) event.preventDefault();
    if (pan || event.button === 1) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const wheel = (event: WheelEvent) => {
    activationBlocked = true;
    windowDragOrigin = null;
    press = null;
    if (pan) return;
    event.preventDefault();
    event.stopPropagation();
    const box = element.getBoundingClientRect();
    if (!canPan) return;
    const scrollScale =
      event.ctrlKey || event.metaKey ? 1 : readTransform().scale;
    viewport.getState().setViewport(
      wheelToViewport(
        viewport.getState(),
        {
          deltaX: event.deltaX / scrollScale,
          deltaY: event.deltaY / scrollScale,
          deltaMode: event.deltaMode,
          zoom: event.ctrlKey || event.metaKey,
          horizontal: event.shiftKey,
        },
        toViewport({ x: event.clientX - box.left, y: event.clientY - box.top }),
      ),
    );
  };
  setSpace(false);
  element.addEventListener('pointerdown', down);
  element.addEventListener('mousedown', mouse, true);
  element.addEventListener('auxclick', mouse);
  element.addEventListener('wheel', wheel, { passive: false });
  element.addEventListener('focusout', focusout);
  element.addEventListener('lostpointercapture', lostCapture);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', reset);
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  document.addEventListener('visibilitychange', hidden);
  return {
    canActivateClick(event: { detail: number }) {
      // Native/assistive button activation has no preceding pointer sequence.
      if (space || pan || (event.detail > 0 && activationBlocked)) return false;
      activationBlocked = true;
      return true;
    },
    startWindowDrag(position: Point) {
      windowDragOrigin = { x: position.x, y: position.y };
      activationBlocked = false;
    },
    moveWindowDrag(position: Point) {
      if (
        windowDragOrigin &&
        Math.hypot(
          position.x - windowDragOrigin.x,
          position.y - windowDragOrigin.y,
        ) > CLICK_TOLERANCE
      )
        activationBlocked = true;
    },
    canMoveWindow: (event: { button?: number }) =>
      event.button !== 1 && !space && !pan,
    dispose() {
      reset();
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('mousedown', mouse, true);
      element.removeEventListener('auxclick', mouse);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('focusout', focusout);
      element.removeEventListener('lostpointercapture', lostCapture);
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
