import type { KeyboardEvent } from 'react';

/**
 * Comment cards sit inside the canvas's interaction surface. A wheel over one
 * must scroll the card, not pan the canvas, and a key pressed in one must not
 * reach editor shortcuts (Delete, tool keys). The renderer listens for wheels
 * natively on the surface, below React's root, so the wheel is stopped with a
 * native listener; keys are stopped where React sees them, before the window.
 */
export function containWheel(element: HTMLElement | null): (() => void) | void {
  if (!element) return;
  const stop = (event: WheelEvent) => event.stopPropagation();
  element.addEventListener('wheel', stop);
  return () => element.removeEventListener('wheel', stop);
}

export function containKeys(event: KeyboardEvent): void {
  event.stopPropagation();
}
