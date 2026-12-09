import { rasterHeaderSize, type RasterFormat } from '@repo/shared';

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The largest image, in pixels, a document or attachment holds: 16384 × 16384.
 * It matches render-core's decode cap, so an image this side of it is always
 * one the render engine agrees to decode.
 */
export const MAX_IMAGE_PIXELS = 16_384 * 16_384;

/**
 * The largest image, in declared pixels, the converter decodes in order to
 * bring it within `MAX_IMAGE_PIXELS`: 512 MP, twice the cap and past any
 * camera's photo. Decoding holds the whole picture in memory (2 GiB of RGBA
 * at this size), so a header declaring more, or no size at all, is refused
 * before anything decodes it: a web page or a plugin chooses those bytes.
 */
export const MAX_DECODE_PIXELS = 2 * MAX_IMAGE_PIXELS;

/** The widest or tallest image, in pixels: the browsers' canvas side limit. */
export const MAX_IMAGE_SIDE = 32_767;

/** Quality of a JPEG this converter encodes. */
export const JPEG_QUALITY = 0.92;

/** What a document keeps as it is: every format the render engine decodes. */
export const DOCUMENT_IMAGE_FORMATS: ReadonlySet<RasterFormat> = new Set([
  'png',
  'jpeg',
  'gif',
  'webp',
]);

/** What a chat attachment keeps as it is: the image types the agent contract accepts. */
export const CHAT_IMAGE_FORMATS: ReadonlySet<RasterFormat> = new Set([
  'png',
  'jpeg',
]);

export function isWithinImageLimits({ width, height }: ImageSize): boolean {
  return (
    width <= MAX_IMAGE_SIDE &&
    height <= MAX_IMAGE_SIDE &&
    width * height <= MAX_IMAGE_PIXELS
  );
}

/**
 * The size an image is encoded at: its own when it is within the limits,
 * otherwise scaled down proportionally, in whole pixels, to fit both the
 * side limit and the pixel cap.
 */
export function fitImageWithinLimits(size: ImageSize): ImageSize {
  if (isWithinImageLimits(size)) return size;
  const { width, height } = size;
  const scale = Math.min(
    MAX_IMAGE_SIDE / width,
    MAX_IMAGE_SIDE / height,
    Math.sqrt(MAX_IMAGE_PIXELS / (width * height)),
  );
  let fitted = {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
  // A rounding step of the square root can land a pixel over the cap.
  while (!isWithinImageLimits(fitted)) {
    fitted =
      fitted.width >= fitted.height
        ? { ...fitted, width: fitted.width - 1 }
        : { ...fitted, height: fitted.height - 1 };
  }
  return fitted;
}

/**
 * Whether any pixel of straight RGBA is not fully opaque. Stops at the first
 * one found.
 */
export function hasTranslucentPixel(rgba: ArrayLike<number>): boolean {
  for (let alpha = 3; alpha < rgba.length; alpha += 4)
    if (rgba[alpha]! < 255) return true;
  return false;
}

/** A converted image is a PNG when anything shows through it, a JPEG otherwise. */
export function encodedMimeType(
  translucent: boolean,
): 'image/png' | 'image/jpeg' {
  return translucent ? 'image/png' : 'image/jpeg';
}

export type ImageConversionPlan =
  /** The bytes are used as they are. */
  | {
      readonly kind: 'keep';
      readonly format: RasterFormat;
      readonly width: number;
      readonly height: number;
    }
  /** The bytes are decoded and encoded again. */
  | { readonly kind: 'convert' };

/**
 * Whether bytes can be used as they are: a format in `keep` whose header
 * declares a size within the limits. Anything else (another format, a header
 * that cannot be read, an image over the limits) is converted.
 */
export function planImageConversion(
  bytes: Uint8Array,
  keep: ReadonlySet<RasterFormat>,
): ImageConversionPlan {
  const header = rasterHeaderSize(bytes);
  if (
    header === null ||
    !keep.has(header.format) ||
    !isWithinImageLimits(header)
  )
    return { kind: 'convert' };
  return {
    kind: 'keep',
    format: header.format,
    width: header.width,
    height: header.height,
  };
}
