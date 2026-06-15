// packages/renderer/src/render-core/decodeImageBitmap.ts
/**
 * OFF-THREAD image decode for the render-core asset channel.
 *
 * THE WIN: render-core's C.5 asset path decoded encoded PNG/JPEG bytes on the
 * RENDER THREAD (`Image::from_encoded` in the `render()` pre-pass) at first
 * paint — a 60–326 ms stall per image-bearing frame, the #1 felt jank on a real
 * doc. The browser's `createImageBitmap(blob)` decodes the image OFF the main /
 * render thread (an internal browser decode thread; the Promise resolves with
 * the decoded bitmap), so doing the decode HERE in TS and handing render-core
 * the raw RGBA pixels makes the render-thread decode disappear (`decodeUs` ≈ 0).
 *
 * Pipeline: encoded bytes → `createImageBitmap` (OFF-THREAD decode) → draw to an
 * `OffscreenCanvas` 2d → `getImageData` → raw UNPREMULTIPLIED RGBA8888
 * (`Uint8ClampedArray`) + width/height. The `getImageData` step is a cheap
 * memcpy of ALREADY-decoded pixels (the expensive part — the decode — already
 * ran off-thread), so the main thread never pays the decode cost.
 *
 * NATIVE / no-`createImageBitmap` fallback: `isOffThreadDecodeAvailable()`
 * returns false → the caller keeps pushing ENCODED bytes via `register_asset`
 * (render-core's Skia decode), unchanged. Web always takes the RGBA path.
 */

/** Decoded raw pixels ready to hand render-core's `register_asset_rgba`. */
export interface DecodedRgba {
  /** Tightly-packed UNPREMULTIPLIED RGBA8888, row-major, top-left origin (w·h·4). */
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Whether the off-thread-decode path is usable in this environment — needs both
 * `createImageBitmap` (the off-thread decode) and an `OffscreenCanvas` 2d
 * context (the cheap pixel read-back). When false the caller falls back to
 * pushing encoded bytes (render-core decodes them). True in every modern browser
 * (the production target); false under jsdom / older runtimes.
 */
export function isOffThreadDecodeAvailable(): boolean {
  return (
    typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function'
  );
}

/**
 * Decode encoded image `bytes` OFF the render thread into raw RGBA pixels.
 * Returns `null` on a decode failure (malformed image, unsupported format, or a
 * missing 2d context) — the caller then falls back to the encoded path so the
 * node still gets a chance to paint. `type` is the MIME hint for the `Blob`
 * (e.g. `'image/png'`); an empty/omitted type lets the browser sniff it.
 *
 * The `await createImageBitmap(blob)` is where the decode happens, and it is
 * OFF-THREAD — that's the whole point. The `getImageData` afterwards copies the
 * already-decoded pixels (cheap), so the main thread never blocks on the decode.
 */
export async function decodeToRgba(
  bytes: Uint8Array,
  type = '',
): Promise<DecodedRgba | null> {
  if (!isOffThreadDecodeAvailable()) return null;
  // Copy the bytes into a standalone ArrayBuffer-backed view so the Blob owns a
  // clean buffer (the input may be a view into a larger, reused heap).
  const blob = new Blob([bytes.slice()], type ? { type } : undefined);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob); // OFF-THREAD decode
  } catch {
    return null; // malformed/unsupported — caller falls back to encoded push
  }
  try {
    const { width, height } = bitmap;
    if (width === 0 || height === 0) return null;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    // getImageData returns UNPREMULTIPLIED RGBA8888 — the exact layout
    // render-core's `register_asset_rgba` wraps (no decode, no unpremul math).
    const { data } = ctx.getImageData(0, 0, width, height);
    return { rgba: data, width, height };
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}
