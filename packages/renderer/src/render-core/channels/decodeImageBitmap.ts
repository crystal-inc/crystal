// packages/renderer/src/render-core/channels/decodeImageBitmap.ts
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
/**
 * Cap on the largest dimension of the RGBA we hand render-core. A source bigger
 * than this is DOWNSCALED here, during decode, so render-core never resizes a
 * multi-megapixel NATIVE raster on its render thread — the measured ~100ms
 * `make_scaled` per first upload (a 4000×3000 photo software-resized 12M px in one
 * atomic op the per-frame scheduler can't slice). The downscale runs via the 2D
 * canvas's GPU-accelerated `drawImage` on the already-off-thread-decoded bitmap, so
 * it costs ~nothing here and shrinks BOTH the heap copy and render-core's upload.
 * Sized so a single first-upload (resize + GPU texture) lands UNDER the ~16ms
 * frame budget (a 2048 cap measured ~30ms; ~1280 lands ~13ms). A source shown
 * larger than this is marginally soft — a v1 trade to keep image-upload frames at
 * 60fps; a future zoom-aware re-decode can sharpen on demand.
 */
const MAX_DECODE_PX = 1280;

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
    const { width: nativeW, height: nativeH } = bitmap;
    if (nativeW === 0 || nativeH === 0) return null;
    // Downscale a too-large source to MAX_DECODE_PX (largest side), preserving
    // aspect. `drawImage(..., w, h)` does the minify on the GPU; render-core then
    // gets a small raster and skips (or cheaply does) its own resize.
    const scale = Math.min(1, MAX_DECODE_PX / Math.max(nativeW, nativeH));
    const width = Math.max(1, Math.round(nativeW * scale));
    const height = Math.max(1, Math.round(nativeH * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // High-quality minify so the downscaled texture stays clean.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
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
