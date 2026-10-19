import type { Bounds } from './liveCollaboration.ts';

const MAX_NATIVE_CAPTURE_PIXELS = 8_000_000;
export function nativeCaptureRequest(bounds: Bounds, dpr: number) {
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height, dpr].every(
      Number.isFinite,
    ) ||
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    dpr <= 0
  )
    throw new Error(
      'Native capture requires finite positive CSS dimensions and DPR',
    );
  const w = Math.round(bounds.width * dpr),
    h = Math.round(bounds.height * dpr);
  if (
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w <= 0 ||
    h <= 0 ||
    w * h > MAX_NATIVE_CAPTURE_PIXELS
  )
    throw new Error('Native capture exceeds bounded device-pixel surface');
  // RenderHost origin is the canvas surface, not the containing app window.
  return { x: 0, y: 0, w, h };
}
export function decodeNativeRgba(
  value: unknown,
  width: number,
  height: number,
): Uint8Array {
  if (
    ![width, height].every(
      (dimension) => Number.isSafeInteger(dimension) && dimension > 0,
    ) ||
    width * height > MAX_NATIVE_CAPTURE_PIXELS
  )
    throw new Error('Native RGBA dimensions exceed bounded surface');
  if (!Array.isArray(value) || value.length !== width * height * 4)
    throw new Error(
      'Native renderer returned empty, malformed or truncated RGBA',
    );
  for (const byte of value) {
    if (
      typeof byte !== 'number' ||
      !Number.isInteger(byte) ||
      byte < 0 ||
      byte > 255
    )
      throw new Error(
        'Native renderer returned empty, malformed or truncated RGBA',
      );
  }
  return Uint8Array.from(value);
}
