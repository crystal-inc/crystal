/** The bytes and the fitting of a layer's image paint. */
import { bytesToHex } from '@repo/shared';
import type { ImageComponent } from '@repo/engine/nodes';
import {
  convertImageCropTile,
  convertImageFit,
  hasImageFill,
} from './convertPaint';
import type { PushWarning } from './importWarnings';
import type {
  FigImages,
  FigmaBlob,
  FigmaNodeChange as NodeChange,
  FigmaPaint,
} from './parseFigFile';

export type ImageSources = (key: string | number) => string | undefined;

/** Resolve each ZIP hash or legacy blob index once across all imported pages.
 * Only the registered keys survive a lookup, never a second set of image bytes. */
export function figImageSources(
  zip: FigImages,
  blobs: FigmaBlob[],
  register: (bytes: Uint8Array) => string,
): ImageSources {
  const sources = new Map<string | number, string>();
  return (key) => {
    const known = sources.get(key);
    if (known !== undefined) return known;
    const bytes = typeof key === 'string' ? zip.get(key) : blobs[key]?.bytes;
    if (!bytes) return undefined;
    const src = register(bytes);
    sources.set(key, src);
    return src;
  };
}

/** The source of one image paint. */
export function resolvePaintImage(
  paint: FigmaPaint,
  images: ImageSources,
  push?: PushWarning,
): string | null {
  // Prefer modern ZIP images, falling back to legacy kiwi blobs.
  const hash = paint.image?.hash;
  const blobIndex = paint.image?.dataBlob;
  const src =
    (hash && images(bytesToHex(hash))) ??
    (blobIndex != null && blobIndex >= 0 ? images(blobIndex) : undefined);
  if (src !== undefined) return src;

  // The paint references an image, but its bytes are absent from the payload
  // (no matching hash in the zip images, no valid blob). The layer still imports,
  // but without the picture: surface why instead of leaving a silent blank.
  push?.(
    'Image',
    'The image data was missing from the imported file, so this layer imported empty',
  );
  return null;
}

/** What an `image` node shows for the layer's first image paint. */
export function resolveLayerImage(
  nc: NodeChange,
  images: ImageSources,
  push?: PushWarning,
): ImageComponent | null {
  const paint =
    hasImageFill(nc.fillPaints) ?? hasImageFill(nc.backgroundPaints);
  if (!paint) return null;
  const fit = convertImageFit(paint.imageScaleMode);
  const extras = convertImageCropTile(paint, fit, push);
  const src = resolvePaintImage(paint, images, push);
  return src === null ? null : { src, fit, ...extras };
}
