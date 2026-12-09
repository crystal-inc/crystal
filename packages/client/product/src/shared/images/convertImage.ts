import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { convertImageTask } from './convertImageTask';
import {
  DOCUMENT_IMAGE_FIT,
  planImageConversion,
  type ImageFit,
} from './imageConversionRules';
import {
  RASTER_MIME_TYPE,
  type RasterFormat,
  type RasterMimeType,
} from '@repo/shared';

/** A raster image ready to go into a document or out as an attachment. */
export interface ConvertedImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mimeType: RasterMimeType;
  readonly width: number;
  readonly height: number;
  /** False when `bytes` are the input's own, unchanged. */
  readonly converted: boolean;
}

export type ImageConversionFailure =
  /** This browser cannot read the image (HEIC in Chromium, not an image at all). */
  | 'unsupported-format'
  /** The image declares more pixels than the converter decodes. */
  | 'too-large'
  /** The image was read but could not be written as a PNG or JPEG. */
  | 'conversion-failed';

const USER_MESSAGES: Readonly<Record<ImageConversionFailure, string>> = {
  'unsupported-format':
    "This image format isn't supported here. Try a PNG, JPEG, GIF or WebP.",
  'too-large': 'This image is too large. Try one under 512 megapixels.',
  'conversion-failed': "This image couldn't be prepared. Try another file.",
};

/** Why an image could not be converted; `userMessage` is what `notifyFailure` shows. */
export class ImageConversionError extends Error {
  override name = 'ImageConversionError';
  readonly kind: ImageConversionFailure;
  readonly userMessage: string;
  constructor(kind: ImageConversionFailure) {
    super(`Image conversion failed: ${kind}`);
    this.kind = kind;
    this.userMessage = USER_MESSAGES[kind];
  }
}

export interface ConvertImageOptions {
  /** Formats used as they are when within the size limits (`DOCUMENT_IMAGE_FORMATS`, `CHAT_IMAGE_FORMATS`). */
  readonly keep: ReadonlySet<RasterFormat>;
  /**
   * The most the result may be (`DOCUMENT_IMAGE_FIT` when absent): a larger
   * image is converted, scaled down until it fits.
   */
  readonly fit?: ImageFit;
  readonly signal?: AbortSignal;
  readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
}

/**
 * The one way a raster image enters a document or a chat attachment. Bytes in
 * a kept format and within the size limits come back unchanged; anything else
 * is decoded off the editor's thread and comes back as a PNG when any pixel
 * is not fully opaque, else a JPEG, scaled down first when it is over the
 * limits. Rejects with `ImageConversionError` when the image cannot be read
 * or written. SVG is not a raster image: callers keep it on their own path.
 */
export async function convertImage(
  source: Blob | Uint8Array<ArrayBuffer>,
  options: ConvertImageOptions,
): Promise<ConvertedImage> {
  const bytes =
    source instanceof Uint8Array
      ? source
      : new Uint8Array(await source.arrayBuffer());
  options.signal?.throwIfAborted();
  const fit = options.fit ?? DOCUMENT_IMAGE_FIT;
  const plan = planImageConversion(bytes, options.keep, fit);
  if (plan.kind === 'keep')
    return {
      bytes,
      mimeType: RASTER_MIME_TYPE[plan.format],
      width: plan.width,
      height: plan.height,
      converted: false,
    };
  // A caller's own array stays theirs: the worker gets a copy.
  const input =
    source instanceof Uint8Array ? bytes.slice().buffer : bytes.buffer;
  const runner = options.runner ?? { run: runBackgroundTask };
  const result = await runner.run(
    convertImageTask,
    { bytes: input, fit },
    {
      transfer: [input],
      ...(options.signal ? { signal: options.signal } : {}),
    },
  );
  if (!result.ok)
    throw new ImageConversionError(
      result.problem === 'undecodable'
        ? 'unsupported-format'
        : result.problem === 'too-large'
          ? 'too-large'
          : 'conversion-failed',
    );
  return {
    bytes: result.bytes,
    mimeType: result.mimeType,
    width: result.width,
    height: result.height,
    converted: true,
  };
}
