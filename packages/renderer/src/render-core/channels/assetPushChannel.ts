import { createCacheScope } from '@repo/shared';
// packages/renderer/src/render-core/channels/assetPushChannel.ts
//
// The ASSET-byte push channel for `RenderCoreCanvasEngine`. Image bytes travel
// on their OWN channel (not the scene delta), so every loaded asset is pushed
// into render-core under the engine registry's stable wire assetId, then kept
// in sync as more assets load. Page switches retain uploaded resources; context
// changes retire pending uploads and re-register bytes under the same
// engine-wide IDs.
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import type { AssetRegistry } from './assetRegistry';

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
}

/**
 * Build the asset push channel over `deps`. Without it, every image node renders
 * as render-core's placeholder (the assetId resolves to no registered bitmap).
 *
 * Every host takes the encoded bytes as they are: render-core decodes and
 * resamples them off the render thread itself (a preparation pool on native,
 * a worker on the web), so the main thread neither decodes nor holds pixels.
 */
export function createAssetPushChannel(
  deps: AssetPushChannelDeps,
): AssetPushChannel {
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

  /**
   * Push one asset under the engine registry's stable assetId, then wake the
   * loop so the image node repaints off its placeholder.
   */
  const pushAsset = (
    src: string,
    bytes: Uint8Array,
    generation: ReturnType<typeof scope.capture>,
  ): void => {
    const core = deps.getCore();
    if (
      deps.isDestroyed() ||
      !core ||
      !scope.isCurrent(generation) ||
      !relevant(src)
    )
      return;
    core.registerAsset(deps.assets.assetIdFor(src), bytes);
    pushed.set(src, bytes);
    deps.markDirty();
  };

  const enqueue = (src: string, bytes: Uint8Array): Promise<void> => {
    syncOwner();
    if (!relevant(src) || pushed.get(src) === bytes) return Promise.resolve();
    const prior = pushing.get(src);
    if (prior && scope.isCurrent(prior.generation) && prior.bytes === bytes)
      return prior.work;
    const generation = scope.capture();
    const task = Promise.resolve(pushAsset(src, bytes, generation)).finally(
      () => {
        pending.delete(task);
        if (pushing.get(src)?.work === task) pushing.delete(src);
      },
    );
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
        // The bytes arrived outside a frame: `pushAsset` markDirty()s once
        // they are registered.
        const live = deps.getSerializer();
        if (!live) return;
        enqueue(entry.src, entry.bytes);
      });
    },
  };
}
