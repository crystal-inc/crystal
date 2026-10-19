import type { TwinToHostMessage } from '@repo/engine/html-export';
import type { ViewportState } from '@repo/engine/geometry';
import { wheelToViewport } from '@repo/renderer';

export type TwinWheelInput = Extract<
  Extract<TwinToHostMessage, { type: 'crystal:input' }>['input'],
  { kind: 'wheel' }
>;

/** Maps a point in twin CSS px (the wheel's clientX/clientY) to canvas-local px. Supplied by the overlay (E5). */
export type TwinPointToCanvas = (
  twinX: number,
  twinY: number,
) => { x: number; y: number };

/**
 * The canvas camera's share of a wheel the twin forwarded: a modifier wheel
 * (or pinch) always zooms the canvas under the pointer; otherwise the twin has
 * already scrolled natively along every axis it could, and only the remainder
 * pans the canvas. `null` when nothing is left for the canvas.
 */
export function routeTwinWheel(
  input: TwinWheelInput,
  viewport: ViewportState,
  toCanvas: TwinPointToCanvas,
): Partial<ViewportState> | null {
  const pointer = toCanvas(input.clientX, input.clientY);
  if (input.ctrlKey || input.metaKey)
    return wheelToViewport(
      viewport,
      {
        deltaX: input.deltaX,
        deltaY: input.deltaY,
        deltaMode: input.deltaMode,
        zoom: true,
        horizontal: false,
      },
      pointer,
    );
  const deltaX = input.canScrollX ? 0 : input.deltaX;
  const deltaY = input.canScrollY ? 0 : input.deltaY;
  if (deltaX === 0 && deltaY === 0) return null;
  return wheelToViewport(
    viewport,
    { deltaX, deltaY, deltaMode: input.deltaMode, zoom: false, horizontal: false },
    pointer,
  );
}
