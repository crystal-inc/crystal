// packages/renderer/src/render-core/channels/assetPushChannel.ts
//
// The ASSET-byte push channel for `RenderCoreCanvasEngine`, plus its decode
// SEMAPHORE (bounded concurrent image decodes). Image bytes travel on their OWN
// channel (not the scene delta), so every loaded asset is pushed into render-core
// under the LIVE serializer's wire assetId, then kept in sync as more assets
// load. Closes over a LIVE serializer getter (not a snapshot) so a page-switch
// that re-points the serializer keeps pushing under the current interned-id
// space. Its `releaseWaiters()` participates in the engine's `destroy` (the same
// semaphore-drain point).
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
}

export interface AssetPushChannel {
  awaitPending(): Promise<void>;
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
  /**
   * The bytes the current core holds per source. Asset ids are engine-wide, so
   * a page switch reuses them; only a new source, replaced bytes or a restored
   * context (`pushAll`) needs another decode.
   */
  const onCore = new Map<string, Uint8Array>();
  const pending = new Set<Promise<void>>();
  /** FIFO grant (true) or teardown cancellation (false), never a fake permit. */
  const decodeWaiters: Array<(granted: boolean) => void> = [];

  /**
   * Push one asset under `serializer`'s wire assetId for its src, then wake the
   * loop so the image node repaints off its placeholder. On the web the encoded
   * bytes are decoded OFF the render thread (`decodeToRgba` → `createImageBitmap`)
   * and pushed as RAW RGBA via `registerAssetRgba` (render-core skips the decode
   * → `decodeUs` ≈ 0). A failed/unavailable off-thread decode falls back to the
   * synchronous encoded push (`registerAsset`), so the image still paints (the
   * decode just lands back on the render thread for that asset). `markDirty()`
   * fires AFTER the pixels are registered, not before — the async decode means a
   * premature wake would paint a frame that still resolves to the placeholder.
   */
  const pushAsset = async (
    serializer: DeltaSerializerV2,
    src: string,
    bytes: Uint8Array,
  ): Promise<void> => {
    const core = deps.getCore();
    if (!core) return;
    const assetId = serializer.resolveAssetId(src);

    // Web fast path: decode off-thread, push raw RGBA (no render-thread decode).
    // `core` is a const local, so its `registerAssetRgba` narrowing survives the
    // await; the render-core handle instance is fixed for the engine's life
    // (only nulled on teardown, caught by the post-await liveness guard).
    if (core.registerAssetRgba && isOffThreadDecodeAvailable()) {
      // Instrument the off-thread image-decode lane (profiler thread view).
      reportImageDecodeEnqueued();
      const decodeStart = performance.now();
      const decoded = await decodeToRgba(bytes);
      reportImageDecodeComplete(performance.now() - decodeStart);
      // The engine may have been torn down while the decode ran.
      if (
        deps.isDestroyed() ||
        !deps.getCore() ||
        deps.getSerializer() !== serializer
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
        onCore.set(src, bytes);
        deps.markDirty();
        return;
      }
      // Off-thread decode failed (malformed / unsupported) — fall through to the
      // encoded push so render-core gets a chance to decode it itself.
    }

    // Encoded fallback (native, jsdom tests, or a failed off-thread decode):
    // render-core decodes the bytes on its render thread (the original C.5 path).
    core.registerAsset(assetId, bytes);
    onCore.set(src, bytes);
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
    serializer: DeltaSerializerV2,
    src: string,
    bytes: Uint8Array,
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
        deps.getSerializer() !== serializer
      )
        return;
      await pushAsset(serializer, src, bytes);
    } finally {
      const next = decodeWaiters.shift();
      // Transfer ownership without opening a slot that a fresh enqueue could
      // steal before the queued acquirer's promise continuation resumes.
      if (next) next(true);
      else decodeInFlight--;
    }
  };

  const enqueue = (
    serializer: DeltaSerializerV2,
    src: string,
    bytes: Uint8Array,
  ): void => {
    const task = pushAssetThrottled(serializer, src, bytes).finally(() =>
      pending.delete(task),
    );
    pending.add(task);
    // The drain reports a rejected push; avoid an unhandled fire-and-forget rejection.
    void task.catch(() => undefined);
  };

  /** Push the registry's assets the core does not already hold. */
  const pushMissingAssets = (serializer: DeltaSerializerV2): void => {
    for (const entry of deps.assets.all()) {
      if (onCore.get(entry.src) === entry.bytes) continue;
      enqueue(serializer, entry.src, entry.bytes);
    }
  };

  return {
    async awaitPending(): Promise<void> {
      while (pending.size > 0) await Promise.all([...pending]);
    },
    pushAll(): void {
      onCore.clear();
      const serializer = deps.getSerializer();
      if (!serializer) return;
      pushMissingAssets(serializer);
    },
    install(): () => void {
      const serializer = deps.getSerializer();
      if (serializer) pushMissingAssets(serializer);
      return deps.assets.subscribe((entry) => {
        // The bytes arrived outside a frame — `pushAsset` markDirty()s once the
        // pixels are registered (synchronously for the encoded fallback, after the
        // off-thread decode resolves for the RGBA path). Throttled so a burst of
        // late-loading images doesn't stall the main thread (see LoAF note above).
        const live = deps.getSerializer();
        if (!live) return;
        enqueue(live, entry.src, entry.bytes);
      });
    },
    releaseWaiters(): void {
      decodeWaiters.splice(0).forEach((resolve) => resolve(false));
    },
  };
}
