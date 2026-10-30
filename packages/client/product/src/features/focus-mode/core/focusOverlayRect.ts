import {
  mapAffinePoint,
  rotationAffine,
  type ViewportState,
} from '@repo/engine/geometry';
import type { FocusDevice } from './focusDevices';

/**
 * Where the live twin sits: a box of NATIVE (pre-zoom) CSS size whose top-left
 * is at `left`/`top` in the overlay's containing block, drawn with
 * `transform: scale(scale) rotate(rotation)` about `0 0` — the same convention
 * the text editor overlay uses, so the twin and the canvas agree at any zoom.
 */
export interface FocusOverlayRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly rotation: number;
}

/**
 * The twin's rect over a frame. `frameWorld` is the frame's world top-left
 * corner and rotation; the box is the device's viewport when one is chosen, else
 * the frame's own size. `origin` is the canvas-local position of the overlay's
 * containing block, subtracted so the result positions inside it — `{0, 0}`
 * inside a canvas session root.
 */
export function focusOverlayRect(input: {
  readonly frameWorld: { x: number; y: number; rotation: number };
  readonly frameSize: { width: number; height: number };
  readonly device: FocusDevice;
  readonly customWidth?: number | null;
  readonly viewport: ViewportState;
  readonly origin: { x: number; y: number };
}): FocusOverlayRect {
  const { frameWorld, frameSize, device, viewport, origin } = input;
  const followsFrame = device.width === null || device.height === null;
  return {
    left: frameWorld.x * viewport.scale + viewport.x - origin.x,
    top: frameWorld.y * viewport.scale + viewport.y - origin.y,
    width:
      input.customWidth ?? (followsFrame ? frameSize.width : device.width!),
    height: followsFrame ? frameSize.height : device.height!,
    scale: viewport.scale,
    rotation: frameWorld.rotation,
  };
}

/**
 * Twin CSS px → canvas-local px: `(rect.left + origin.x, rect.top + origin.y)
 * + R(rotation)·(x·scale, y·scale)`. Implements E4's `TwinPointToCanvas` over a
 * rect built with the same `origin`.
 */
export function twinPointToCanvas(
  rect: FocusOverlayRect,
  origin: { x: number; y: number },
  twinX: number,
  twinY: number,
): { x: number; y: number } {
  const turned = mapAffinePoint(rotationAffine(rect.rotation), {
    x: twinX * rect.scale,
    y: twinY * rect.scale,
  });
  return {
    x: rect.left + origin.x + turned.x,
    y: rect.top + origin.y + turned.y,
  };
}
