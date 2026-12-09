import { createCacheScope } from '@repo/shared';
// packages/renderer/src/render-core/channels/assetPushChannel.ts
//
// The ASSET-byte push channel for `RenderCoreCanvasEngine`, plus its decode
// SEMAPHORE (bounded concurrent image decodes). Image bytes travel on their OWN
// channel (not the scene delta), so every loaded asset is pushed into render-core
// under the engine registry's stable wire assetId, then kept in sync as more
// assets load. Page switches retain uploaded resources; context changes retire
// pending uploads and re-register bytes under the same engine-wide IDs. Its
// `releaseWaiters()` participates in the engine's destroy semaphore drain.
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import type { AssetRegistry } from './assetRegistry';
import { decodeToRgba, isOffThreadDecodeAvailable } from './decodeImageBitmap';
import {
  reportImageDecodeEnqueued,
  reportImageDecodeComplete,
} from '../instrumentation/renderInstrumentation';

/**
 * Max image decodes whose MAIN-THREAD tail runs concurrently (the LoAF fix).
 * `createImageBitmap` decodes off-thread, but the `getImageData` pixel
 * extraction + the RGBA→wasm-heap copy run on the MAIN thread once it resolves.
 * Firing a whole page's images at once drains all those continuations back-to-
 * back in ONE microtask turn → a multi-hundred-ms main-thread block (a Long
 * Animation Frame). Capping the burst width spreads that tail across frames so
 * the main thread keeps breathing between decodes.
 */
const MAX_CONCURRENT_IMAGE_DECODES = 3;

/** The engine state the asset push channel reads — all LIVE getters, no snapshots. */
export interface AssetPushChannelDeps {
  /** Engine-owned encoded bytes; shared across page bindings, disposed with the engine. */
  assets: AssetRegistry;
  /** The render-core handle (or `null` before init / after destroy). */
  getCore(): RenderCoreHost | null;
  /** The active page's delta serializer (or `null` before bind / after destroy). */
  getSerializer(): DeltaSerializerV2 | null;
  /** Whether the owning engine has been torn down (an in-flight push bails). */
  isDestroyed(): boolean;
  /** Wake the render-on-demand loop once the pushed bytes land (repaint). */
  markDirty(): void;
  /** Known animation-only sources must still belong to a live view. */
  shouldPush?(src: string): boolean;
}

export interface AssetPushChannel {
  awaitPending(): Promise<void>;
  /** Host-ordered registration readiness; GPU admission belongs to the render prepass. */
  ensurePushed(src: string): Promise<boolean>;
  isPushed(src: string): boolean;
  dispose(): void;
  /** Push every currently-registered asset again (a restored context lost them). */
  pushAll(): void;
  /**
   * Push every loaded asset the core does not already hold, then keep pushing
   * as more assets load.
   * Returns a disposer detaching the engine-owned registry listener.
   */
  install(): () => void;
  /**
   * Cancel queued decode acquirers without granting permits (the engine's
   * `destroy` path). Active decodes retain and release their own permits.
   */
  releaseWaiters(): void;
}

/**
 * Build the asset push channel over `deps`. Without it, every image node renders
 * as render-core's placeholder (the assetId resolves to no registered bitmap).
 *
 * OFF-THREAD DECODE (the perf fix): on the web the bytes are decoded OFF the
 * render thread in TS (`createImageBitmap`) and pushed as RAW RGBA via
 * `registerAssetRgba`, so render-core never runs the C.5 `from_encoded` stall
 * (`decodeUs` ≈ 0). The placeholder shows while the async decode is in flight;
 * each push `markDirty()`s AFTER the pixels land so the image node repaints off
 * its placeholder. A non-`createImageBitmap` environment / a handle without
 * `registerAssetRgba` falls back to the synchronous encoded push.
 */
export function createAssetPushChannel(
  deps: AssetPushChannelDeps,
): AssetPushChannel {
  /** Permits held by active decodes or handed directly to queued acquirers. */
  let decodeInFlight = 0;
  // Owner: engine. Valid for the current core/context, including page switches;
  // capacity is the engine registry's loaded source set. Reset on context restore.
  const scope = createCacheScope();
  const pushed = scope.map<string, Uint8Array>();
  const pushing = new Map<
    string,
    {
      bytes: Uint8Array;
      generation: ReturnType<typeof scope.capture>;
      work: Promise<void>;
    }
  >();
  let ownerCore = deps.getCore();
  const syncOwner = (): void => {
    const core = deps.getCore();
    if (core !== ownerCore) {
      scope.clear();
      ownerCore = core;
    }
  };
  const relevant = (src: string) =>
    !scope.disposed && (deps.shouldPush?.(src) ?? true);
  const pending = new Set<Promise<void>>();
  /** FIFO grant (true) or teardown cancellation (false), never a fake permit. */
  const decodeWaiters: Array<(granted: boolean) => void> = [];

  /**
   * Push one asset under the engine registry's stable assetId, then wake the
   * loop so the image node repaints off its placeholder. A host that prepares
   * images off its render thread itself (`preparesImagesOffThread`) takes the
   * encoded bytes as they are. Otherwise, on the web, the encoded
   * bytes are decoded OFF the render thread (`decodeToRgba` → `createImageBitmap`)
   * and pushed as RAW RGBA via `registerAssetRgba` (render-core skips the decode
   * → `decodeUs` ≈ 0). A failed/unavailable off-thread decode falls back to the
   * synchronous encoded push (`registerAsset`), so the image still paints (the
   * decode just lands back on the render thread for that asset). `markDirty()`
   * fires AFTER the pixels are registered, not before — the async decode means a
   * premature wake would paint a frame that still resolves to the placeholder.
   */
  const pushAsset = async (
    src: string,
    bytes: Uint8Array,
    generation: ReturnType<typeof scope.capture>,
  ): Promise<void> => {
    const core = deps.getCore();
    if (!core || !scope.isCurrent(generation) || !relevant(src)) return;
    const assetId = deps.assets.assetIdFor(src);

    // Web fast path: decode off-thread, push raw RGBA (no render-thread decode).
    // `core` is a const local, so its `registerAssetRgba` narrowing survives the
    // await; the render-core handle instance is fixed for the engine's life
    // (only nulled on teardown, caught by the post-await liveness guard).
    if (
      core.registerAssetRgba &&
      !core.preparesImagesOffThread &&
      isOffThreadDecodeAvailable()
    ) {
      // Instrument the off-thread image-decode lane (profiler thread view).
      reportImageDecodeEnqueued();
      const decodeStart = performance.now();
      const decoded = await decodeToRgba(bytes);
      reportImageDecodeComplete(performance.now() - decodeStart);
      // The engine may have been torn down while the decode ran.
      if (
        deps.isDestroyed() ||
        deps.getCore() !== core ||
        deps.assets.get(src) !== bytes ||
        !scope.isCurrent(generation) ||
        !relevant(src)
      )
        return;
      if (decoded) {
        // `getImageData` yields a `Uint8ClampedArray`; the wasm heap copy takes a
        // plain `Uint8Array` view over the SAME bytes (no copy — same buffer).
        const rgba = new Uint8Array(
          decoded.rgba.buffer,
          decoded.rgba.byteOffset,
          decoded.rgba.byteLength,
        );
        core.registerAssetRgba(assetId, rgba, decoded.width, decoded.height);
        pushed.set(src, bytes);
        deps.markDirty();
        return;
      }
      // Off-thread decode failed (malformed / unsupported) — fall through to the
      // encoded push so render-core gets a chance to decode it itself.
    }

    // Encoded bytes: a host preparing images off its render thread (native, the
    // browser canvas's worker), jsdom tests, or a failed off-thread decode.
    core.registerAsset(assetId, bytes);
    pushed.set(src, bytes);
    deps.markDirty();
  };

  /**
   * {@link pushAsset} bounded to `MAX_CONCURRENT_IMAGE_DECODES` in-flight at once.
   * A page-open or page-switch pushes every image asset simultaneously; each one's
   * `getImageData` + heap-copy tail runs on the MAIN thread when its decode
   * resolves, and unbounded they all drain in one microtask turn (the 441ms LoAF).
   * Acquiring a slot before the decode (and releasing in `finally`, handing the
   * slot to the next FIFO waiter) caps how many of those main-thread tails land
   * together, so the burst is spread across frames. No effect on a single image.
   */
  const pushAssetThrottled = async (
    src: string,
    bytes: Uint8Array,
    generation: ReturnType<typeof scope.capture>,
  ): Promise<void> => {
    if (decodeInFlight >= MAX_CONCURRENT_IMAGE_DECODES) {
      const granted = await new Promise<boolean>((resolve) =>
        decodeWaiters.push(resolve),
      );
      if (!granted) return;
    } else {
      decodeInFlight++;
    }
    try {
      // A granted permit remains owned even when its page became obsolete.
      // Return it through the same finally as a completed or failed decode.
      if (
        deps.isDestroyed() ||
        !deps.getCore() ||
        !scope.isCurrent(generation) ||
        !relevant(src)
      )
        return;
      await pushAsset(src, bytes, generation);
    } finally {
      const next = decodeWaiters.shift();
      // Transfer ownership without opening a slot that a fresh enqueue could
      // steal before the queued acquirer's promise continuation resumes.
      if (next) next(true);
      else decodeInFlight--;
    }
  };

  const enqueue = (src: string, bytes: Uint8Array): Promise<void> => {
    syncOwner();
    if (!relevant(src) || pushed.get(src) === bytes) return Promise.resolve();
    const prior = pushing.get(src);
    if (prior && scope.isCurrent(prior.generation) && prior.bytes === bytes)
      return prior.work;
    const generation = scope.capture();
    const task = pushAssetThrottled(src, bytes, generation).finally(() => {
      pending.delete(task);
      if (pushing.get(src)?.work === task) pushing.delete(src);
    });
    pushing.set(src, { bytes, generation, work: task });
    pending.add(task);
    void task.catch(() => undefined);
    return task;
  };

  /** Push the registry's assets the core does not already hold. */
  const pushMissingAssets = (): void => {
    syncOwner();
    for (const entry of deps.assets.all()) {
      if (pushed.get(entry.src) === entry.bytes) continue;
      enqueue(entry.src, entry.bytes);
    }
  };

  return {
    dispose(): void {
      scope.dispose();
      decodeWaiters.splice(0).forEach((resolve) => resolve(false));
      pushing.clear();
    },
    isPushed(src): boolean {
      syncOwner();
      const bytes = deps.assets.get(src);
      return bytes !== undefined && pushed.get(src) === bytes;
    },
    async ensurePushed(src): Promise<boolean> {
      syncOwner();
      const generation = scope.capture();
      await deps.assets.ensureLoaded(src);
      if (!scope.isCurrent(generation) || !relevant(src)) return false;
      const serializer = deps.getSerializer();
      const bytes = deps.assets.get(src);
      if (!serializer || !bytes) return false;
      await enqueue(src, bytes);
      return (
        scope.isCurrent(generation) &&
        relevant(src) &&
        pushed.get(src) === bytes
      );
    },
    async awaitPending(): Promise<void> {
      while (pending.size > 0) await Promise.all([...pending]);
    },
    pushAll(): void {
      scope.clear();
      syncOwner();
      const serializer = deps.getSerializer();
      if (!serializer) return;
      pushMissingAssets();
    },
    install(): () => void {
      const serializer = deps.getSerializer();
      if (serializer) pushMissingAssets();
      return deps.assets.subscribe((entry) => {
        // The bytes arrived outside a frame — `pushAsset` markDirty()s once the
        // pixels are registered (synchronously for the encoded fallback, after the
        // off-thread decode resolves for the RGBA path). Throttled so a burst of
        // late-loading images doesn't stall the main thread (see LoAF note above).
        const live = deps.getSerializer();
        if (!live) return;
        enqueue(entry.src, entry.bytes);
      });
    },
    releaseWaiters(): void {
      decodeWaiters.splice(0).forEach((resolve) => resolve(false));
    },
  };
}
