import type { LocalAgentEditorWorkObserver } from '@repo/api-contracts/local-ai/helper';
import { sceneImageKeys } from '@repo/design-render/rasterScene';
import type { SceneGraph } from '@repo/engine/scene';
import {
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneImageResourceV1,
} from '@repo/engine/serialization';
import { parseCandidateImageDimensions } from '@repo/renderer/render-core/browserCandidateRuntime';
import type { SceneImageSource } from './sceneResources';

type ImageMime = NativeSceneImageResourceV1['mimeType'];

function sniffImageMime(bytes: Uint8Array): ImageMime | null {
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/**
 * Every image the scene draws that the document can serve, within what the rasterizer admits
 * (`budget`: resources and input bytes left after the fonts); the rest are named, not fatal.
 */
export async function collectSceneImages(
  graph: SceneGraph,
  read: (key: string) => Promise<Uint8Array | undefined>,
  budget: { count: number; bytes: number },
  observer?: LocalAgentEditorWorkObserver,
  signal?: AbortSignal,
): Promise<{
  images: SceneImageSource[];
  missingImages: string[];
}> {
  const images: SceneImageSource[] = [];
  const missingImages: string[] = [];
  let bytesLeft = budget.bytes;
  const keys = sceneImageKeys(graph);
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
    slowestItemMs = Math.max(slowestItemMs, performance.now() - itemStartedAt);
    const mimeType = bytes ? sniffImageMime(bytes) : null;
    if (
      !bytes ||
      !mimeType ||
      bytes.byteLength > NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes ||
      bytes.byteLength > bytesLeft ||
      images.length >= budget.count
    ) {
      missingImages.push(key);
      continue;
    }
    try {
      const { width, height } = parseCandidateImageDimensions(bytes, mimeType);
      images.push({
        id: key,
        mimeType,
        width,
        height,
        // Own an independent copy across the remaining asynchronous reads.
        bytes: new Uint8Array(bytes),
      });
      bytesLeft -= bytes.byteLength;
    } catch {
      missingImages.push(key);
    }
  }
  emit({
    stage: 'images',
    state: 'completed',
    elapsedMs: performance.now() - startedAt,
    execution: 'async',
    itemCount: images.length,
    byteCount: budget.bytes - bytesLeft,
    slowestItemMs,
  });
  return { images, missingImages };
}
