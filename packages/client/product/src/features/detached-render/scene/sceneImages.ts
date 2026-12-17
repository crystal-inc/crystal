import type { LocalAgentEditorWorkObserver } from '@repo/api-contracts/local-ai/helper';
import {
  sceneImageKeys,
  paintedSceneNodes,
} from '@repo/design-render/rasterScene';
import type { SceneGraph } from '@repo/engine/scene';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import { CANDIDATE_RENDER_LIMITS } from '@repo/renderer/render-core/candidateRenderLimits';
import {
  declaredPixelCount,
  rasterHeaderSize,
  type RasterFormat,
} from '@repo/shared';
import {
  ImageConversionError,
  convertImage,
} from '@/shared/images/convertImage';
import {
  planImageConversion,
  type ImageFit,
} from '@/shared/images/imageConversionRules';
import type { SceneImageSource } from './sceneResources';

/** What a detached scene takes as it is: the native scene resource's types (no GIF). */
const SCENE_IMAGE_FORMATS: ReadonlySet<RasterFormat> = new Set([
  'png',
  'jpeg',
  'webp',
]);

/** The widest or tallest image a detached session registers. */
const SCENE_IMAGE_SIDE = CANDIDATE_RENDER_LIMITS.maxDimension;

/** The pixels every image of one detached session decodes to, together. */
const SCENE_IMAGE_PIXELS = CANDIDATE_RENDER_LIMITS.maxPixels;

export interface SceneImages {
  readonly images: SceneImageSource[];
  /** The keys no image could be made of: unreadable, or past the count limit. */
  readonly missingImages: string[];
  /**
   * The images that go in smaller than the document holds them, by key: the
   * scene's width over the image's own. A tiled image keeps its period by it.
   */
  readonly scaled: ReadonlyMap<string, number>;
}

/**
 * Every image the scene draws, within what a detached session admits (`budget`:
 * resources and input bytes left after the fonts). An image is never left out
 * for its size or its format: one over the session's side, its share of the
 * session's pixels or its share of the bytes, or in a format the scene does
 * not carry, is converted in the background (`convertImage`) to fit. Only an
 * image that cannot be read, or one past the count limit, is named missing.
 */
export async function collectSceneImages(
  graph: SceneGraph,
  read: (key: string) => Promise<Uint8Array | undefined>,
  budget: { count: number; bytes: number },
  observer?: LocalAgentEditorWorkObserver,
  signal?: AbortSignal,
  roots?: readonly string[],
): Promise<SceneImages> {
  const missingImages: string[] = [];
  const keys = sceneImageKeys(graph, roots && paintedSceneNodes(graph, roots));
  const startedAt = performance.now();
  let slowestItemMs = 0;
  const emit = (event: Parameters<LocalAgentEditorWorkObserver>[0]) => {
    try {
      observer?.(event);
    } catch {
      /* Best effort. */
    }
  };
  emit({
    stage: 'images',
    state: 'started',
    elapsedMs: 0,
    execution: 'async',
    itemCount: keys.length,
  });

  const sources: { key: string; bytes: Uint8Array; pixels: number }[] = [];
  let itemIndex = 0;
  for (const key of keys) {
    signal?.throwIfAborted();
    emit({
      stage: 'images',
      state: 'progress',
      elapsedMs: performance.now() - startedAt,
      execution: 'async',
      itemIndex: itemIndex++,
      slowestItemMs,
    });
    const itemStartedAt = performance.now();
    let bytes: Uint8Array | undefined;
    try {
      bytes = await read(key);
    } catch {
      signal?.throwIfAborted();
      bytes = undefined;
    }
    // An image whose header names no size is converted first, to learn it.
    if (bytes && sidePixels(bytes) === null)
      bytes = await sizedImage(bytes, signal);
    slowestItemMs = Math.max(slowestItemMs, performance.now() - itemStartedAt);
    const pixels = bytes ? sidePixels(bytes) : null;
    if (!bytes || pixels === null || sources.length >= budget.count) {
      missingImages.push(key);
      continue;
    }
    sources.push({ key, bytes, pixels });
  }

  // Each image's share of the session: its pixels scaled evenly to fit the
  // session's together; of the bytes, its own for an image going in as it
  // is, and an even part of the rest for each one converted.
  const totalPixels = sources.reduce((sum, { pixels }) => sum + pixels, 0);
  const pixelScale = Math.min(1, SCENE_IMAGE_PIXELS / totalPixels);
  const fits = sources.map(({ pixels }): ImageFit => ({
    maxPixels: Math.max(1, Math.floor(pixels * pixelScale)),
    maxSide: SCENE_IMAGE_SIDE,
    maxBytes: NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
  }));
  const byteShares = shareBytes(
    sources.map(({ bytes }, index) =>
      planImageConversion(bytes, SCENE_IMAGE_FORMATS, fits[index]).kind ===
      'keep'
        ? bytes.byteLength
        : Infinity,
    ),
    budget.bytes,
  );
  const images: SceneImageSource[] = [];
  const scaled = new Map<string, number>();
  let byteCount = 0;
  for (const [index, { key, bytes }] of sources.entries()) {
    signal?.throwIfAborted();
    const fit: ImageFit = {
      ...fits[index]!,
      maxBytes: Math.min(fits[index]!.maxBytes!, byteShares[index]!),
    };
    let image;
    try {
      image = await convertImage(new Uint8Array(bytes), {
        keep: SCENE_IMAGE_FORMATS,
        fit,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (!(error instanceof ImageConversionError)) throw error;
      missingImages.push(key);
      continue;
    }
    if (image.mimeType === 'image/gif') {
      missingImages.push(key);
      continue;
    }
    const own = rasterHeaderSize(bytes);
    if (image.converted && own && image.width !== own.width)
      scaled.set(key, image.width / own.width);
    images.push({
      id: key,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      bytes: image.bytes,
    });
    byteCount += image.bytes.byteLength;
  }
  emit({
    stage: 'images',
    state: 'completed',
    elapsedMs: performance.now() - startedAt,
    execution: 'async',
    itemCount: images.length,
    byteCount,
    slowestItemMs,
  });
  return { images, missingImages, scaled };
}

/**
 * `budget` split between `needs`: smallest first, each gets what it needs or
 * an even part of what is left, whichever is less, so the shares never sum
 * past the budget and no image gives up bytes another does not use.
 */
function shareBytes(needs: readonly number[], budget: number): number[] {
  const shares = needs.map(() => 0);
  let left = Math.max(0, budget);
  const order = needs
    .map((_, index) => index)
    .sort((a, b) =>
      needs[a]! < needs[b]! ? -1 : needs[a]! > needs[b]! ? 1 : 0,
    );
  for (const [rank, index] of order.entries()) {
    shares[index] = Math.min(
      needs[index]!,
      Math.floor(left / (order.length - rank)),
    );
    left -= shares[index]!;
  }
  return shares;
}

/**
 * `bytes` converted to a format the session takes, within its side and pixel
 * limits, so their header names their size; `undefined` when they do not
 * convert.
 */
async function sizedImage(
  bytes: Uint8Array,
  signal: AbortSignal | undefined,
): Promise<Uint8Array | undefined> {
  try {
    const image = await convertImage(new Uint8Array(bytes), {
      keep: SCENE_IMAGE_FORMATS,
      fit: { maxPixels: SCENE_IMAGE_PIXELS, maxSide: SCENE_IMAGE_SIDE },
      ...(signal ? { signal } : {}),
    });
    return image.bytes;
  } catch (error) {
    if (error instanceof ImageConversionError) return undefined;
    throw error;
  }
}

/**
 * The pixels an image would have within the session's side limit, from its
 * header; `null` when no size can be read from it.
 */
function sidePixels(bytes: Uint8Array): number | null {
  const header = rasterHeaderSize(bytes);
  if (header) {
    const { width, height } = header;
    const scale = Math.min(
      1,
      SCENE_IMAGE_SIDE / width,
      SCENE_IMAGE_SIDE / height,
    );
    return Math.ceil(width * height * scale * scale);
  }
  const pixels = declaredPixelCount(bytes);
  return pixels === null
    ? null
    : Math.min(pixels, SCENE_IMAGE_SIDE * SCENE_IMAGE_SIDE);
}
