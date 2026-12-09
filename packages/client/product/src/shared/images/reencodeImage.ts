import { declaredPixelCount, rasterHeaderSize } from '@repo/shared';
import {
  JPEG_QUALITY,
  MAX_DECODE_PIXELS,
  encodedMimeType,
  DOCUMENT_IMAGE_FIT,
  fitImageWithinLimits,
  hasTranslucentPixel,
  type ImageFit,
} from './imageConversionRules';

export type ReencodedImage =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array<ArrayBuffer>;
      readonly mimeType: 'image/png' | 'image/jpeg';
      readonly width: number;
      readonly height: number;
    }
  /**
   * `undecodable`: this browser cannot read the bytes (HEIC in Chromium, a
   * file that is not an image). `too-large`: the header declares more than
   * `MAX_DECODE_PIXELS`, or no size fits its bytes. `unencodable`: it read
   * them but could not write a PNG or JPEG.
   */
  | {
      readonly ok: false;
      readonly problem: 'undecodable' | 'too-large' | 'unencodable';
    };

/** Rows of about this many pixels are read at a time while looking for alpha. */
const ALPHA_SCAN_PIXELS = 1 << 20;

/** Smaller encodes tried for a `maxBytes` before giving up. */
const BYTE_FIT_ATTEMPTS = 6;

/**
 * Decode image bytes with the browser's own decoders, scale the picture down
 * when it is over `fit` (`fitImageWithinLimits`), and encode it as a PNG
 * when any pixel is not fully opaque, else as a JPEG. An encode over the
 * fit's bytes is encoded again smaller until it fits. Runs on the calling
 * thread; the editor calls it in the background worker (`convertImageTask`).
 */
export async function reencodeImage(
  bytes: Uint8Array<ArrayBuffer>,
  options: { readonly fit?: ImageFit; readonly signal?: AbortSignal } = {},
): Promise<ReencodedImage> {
  const { fit = DOCUMENT_IMAGE_FIT, signal } = options;
  const maxBytes = fit.maxBytes ?? Infinity;
  if (typeof createImageBitmap !== 'function')
    return { ok: false, problem: 'undecodable' };
  // Decoding holds every pixel in memory, so the size the header declares is
  // checked first; bytes declaring none are not decoded at all. A picture over
  // the limits is decoded straight to the size it is encoded at.
  const pixels = declaredPixelCount(bytes);
  if (pixels === null) return { ok: false, problem: 'undecodable' };
  if (pixels > MAX_DECODE_PIXELS) return { ok: false, problem: 'too-large' };
  const declared = rasterHeaderSize(bytes);
  const fitted = declared && fitImageWithinLimits(declared, fit);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes]), {
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
      ...(fitted && fitted !== declared
        ? {
            resizeWidth: fitted.width,
            resizeHeight: fitted.height,
            resizeQuality: 'high' as const,
          }
        : {}),
    });
  } catch {
    return { ok: false, problem: 'undecodable' };
  }
  try {
    signal?.throwIfAborted();
    if (bitmap.width === 0 || bitmap.height === 0)
      return { ok: false, problem: 'undecodable' };
    if (typeof OffscreenCanvas !== 'function')
      return { ok: false, problem: 'unencodable' };
    const { width, height } = fitImageWithinLimits(bitmap, fit);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return { ok: false, problem: 'unencodable' };
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const mimeType = encodedMimeType(
      canvasHasTranslucentPixel(context, width, height),
    );
    const encode = async (source: OffscreenCanvas): Promise<Blob | null> => {
      signal?.throwIfAborted();
      const blob = await source.convertToBlob({
        type: mimeType,
        ...(mimeType === 'image/jpeg' ? { quality: JPEG_QUALITY } : {}),
      });
      return blob.type === mimeType ? blob : null;
    };
    let size = { width, height };
    let blob = await encode(canvas);
    // Encoded size follows the pixel count, so each retry scales the area by
    // the bytes it is over, with a margin.
    for (
      let attempt = 0;
      blob && blob.size > maxBytes && attempt < BYTE_FIT_ATTEMPTS;
      attempt += 1
    ) {
      const scale = Math.sqrt(maxBytes / blob.size) * 0.9;
      size = {
        width: Math.max(1, Math.floor(size.width * scale)),
        height: Math.max(1, Math.floor(size.height * scale)),
      };
      const smaller = new OffscreenCanvas(size.width, size.height);
      const smallerContext = smaller.getContext('2d');
      if (!smallerContext) return { ok: false, problem: 'unencodable' };
      smallerContext.imageSmoothingEnabled = true;
      smallerContext.imageSmoothingQuality = 'high';
      smallerContext.drawImage(canvas, 0, 0, size.width, size.height);
      blob = await encode(smaller);
    }
    if (!blob) return { ok: false, problem: 'unencodable' };
    if (blob.size > maxBytes) return { ok: false, problem: 'too-large' };
    return {
      ok: true,
      bytes: new Uint8Array(await blob.arrayBuffer()),
      mimeType,
      ...size,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, problem: 'unencodable' };
  } finally {
    bitmap.close();
  }
}

/** Reads the canvas in strips, so a large picture is never read whole. */
function canvasHasTranslucentPixel(
  context: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  const rows = Math.max(1, Math.floor(ALPHA_SCAN_PIXELS / width));
  for (let top = 0; top < height; top += rows) {
    const strip = context.getImageData(
      0,
      top,
      width,
      Math.min(rows, height - top),
    );
    if (hasTranslucentPixel(strip.data)) return true;
  }
  return false;
}
