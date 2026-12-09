import { createCacheScope } from '@repo/shared';
import { ANIMATION_MAX_CLIPS } from '../generated/deltaLayoutV2';
import type { AssetPushChannel } from '../channels/assetPushChannel';
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { validateAnimationInstanceTracks } from './encodeAnimationInstances';
import { encodeAnimationClip } from './encodeAnimationClip';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationInstance,
  CanvasAnimationLease,
  CanvasAnimationPort,
  CanvasAnimationSnapshotInstance,
} from './types';

interface Deps {
  channel: AssetPushChannel;
  getCore(): RenderCoreHost | null;
  getSerializer(): DeltaSerializerV2 | null;
  markDirty(): void;
  now?(): number;
}
interface CatalogEntry {
  catalog: CanvasAnimationCatalog;
  ids: Map<string, number>;
  users: number;
  ready: Set<string>;
  pending: Map<string, Promise<void>>;
}
interface AcceptedInstance {
  value: CanvasAnimationInstance;
  instanceId: number;
  acceptedAt: number;
  elapsedMs: number;
}
interface LeaseState {
  entry: CatalogEntry;
  instances: Map<string, AcceptedInstance>;
  disposed: boolean;
}

/** Engine-owned catalogs; page-owned terminal leases. No timer or independent image cache. */
export class CanvasAnimations implements CanvasAnimationPort {
  private readonly scope = createCacheScope();
  // Owner: engine. Immutable fingerprint validity; capped by 64 catalogs/1024 clips,
  // disposed with the engine. Image bytes/decodes live in AssetRegistry/channel.
  private readonly catalogs = this.scope.map<string, CatalogEntry>();
  private readonly sources = this.scope.set<string>();
  private readonly leases = new Set<LeaseState>();
  private readonly invalidationListeners = new Set<() => void>();
  private nextClipId = 1;
  private nextInstanceId = 1;
  private binding = {};
  private current: readonly CanvasAnimationSnapshotInstance[] = [];
  private readonly deps: Deps;
  constructor(deps: Deps) {
    this.deps = deps;
  }
  get supportsInstanceTransitions(): boolean {
    return this.deps.getCore()?.supportsAnimationInstanceTransitions === true;
  }
  private now(): number {
    return this.deps.now?.() ?? performance.now();
  }

  acquire(catalog: CanvasAnimationCatalog): CanvasAnimationLease {
    if (this.scope.disposed) return { set() {}, dispose() {} };
    if (this.leases.size >= 1024)
      throw new Error('Animation lease capacity exceeded');
    if (catalog.formatVersion !== 2 || !catalog.sourceFingerprint)
      throw new Error('Invalid animation catalog version/fingerprint');
    let entry = this.catalogs.get(catalog.sourceFingerprint);
    if (
      entry &&
      entry.catalog !== catalog &&
      JSON.stringify(entry.catalog) !== JSON.stringify(catalog)
    )
      throw new Error('Conflicting animation catalog fingerprint');
    if (!entry) {
      if (
        this.catalogs.size >= 64 ||
        this.nextClipId + catalog.clips.length - 1 > ANIMATION_MAX_CLIPS ||
        catalog.images.length > 256
      )
        throw new Error('Animation catalog capacity exceeded');
      const images = new Map(catalog.images.map((image) => [image.id, image]));
      if (
        images.size !== catalog.images.length ||
        new Set(catalog.clips.map((c) => c.id)).size !== catalog.clips.length
      )
        throw new Error('Duplicate animation resource ID');
      for (const clip of catalog.clips)
        encodeAnimationClip(clip, (id) => {
          const image = images.get(id);
          if (!image) throw new Error('Unknown animation image');
          return { ...image, assetId: 1 };
        });
      entry = {
        catalog,
        ids: new Map(catalog.clips.map((clip) => [clip.id, this.nextClipId++])),
        users: 0,
        ready: this.scope.set<string>(),
        pending: new Map(),
      };
      this.catalogs.set(catalog.sourceFingerprint, entry);
      for (const image of catalog.images) this.sources.add(image.src);
    }
    const state: LeaseState = { entry, instances: new Map(), disposed: false };
    this.leases.add(state);
    entry.users++;
    this.prepare(entry);
    return {
      set: (values) => {
        if (state.disposed || this.scope.disposed) return;
        const total = [...this.leases].reduce(
          (sum, lease) =>
            sum + (lease === state ? values.length : lease.instances.size),
          0,
        );
        if (
          values.length > 1024 ||
          total > 4096 ||
          this.nextInstanceId + values.length > 0xffffffff
        )
          throw new Error('Animation instance capacity exceeded');
        const next = new Map<string, AcceptedInstance>();
        const now = this.now();
        for (const value of values) {
          this.validate(value, entry);
          if (next.has(value.id))
            throw new Error('Duplicate animation instance ID');
          const prior = state.instances.get(value.id);
          const matching =
            prior?.value.generation === value.generation &&
            prior.value.clipId === value.clipId;
          next.set(value.id, {
            value,
            instanceId: prior?.instanceId ?? this.nextInstanceId++,
            acceptedAt: matching ? prior.acceptedAt : now,
            elapsedMs: matching ? prior.elapsedMs : value.elapsedMs,
          });
        }
        state.instances = next;
        this.rebuild();
      },
      dispose: () => this.disposeLease(state),
    };
  }

  subscribeInvalidation(listener: () => void): () => void {
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  }
  /** Called only after the graph owner's new serializer and readback ports exist. */
  publishBindingInvalidation(): void {
    for (const listener of [...this.invalidationListeners]) listener();
  }

  snapshot(): readonly CanvasAnimationSnapshotInstance[] {
    return this.current;
  }
  isAnimationSource(src: string): boolean {
    return this.sources.has(src);
  }
  needsImage(src: string): boolean {
    for (const entry of this.catalogs.values())
      if (
        entry.users > 0 &&
        entry.catalog.images.some((image) => image.src === src)
      )
        return true;
    return false;
  }
  /** Context recreation or a different serializer's resource maps. Node-only bulk keeps assets/definitions valid. */
  rebind(): void {
    this.binding = {};
    for (const entry of this.catalogs.values()) {
      entry.ready.clear();
      entry.pending.clear();
      this.prepare(entry);
    }
    this.rebuild();
  }
  /** A page switch terminates old leases even when their async bytes arrive later. */
  retireLeases(): void {
    for (const lease of [...this.leases]) this.disposeLease(lease);
  }
  dispose(): void {
    this.retireLeases();
    this.binding = {};
    this.scope.dispose();
    this.invalidationListeners.clear();
  }

  private disposeLease(state: LeaseState): void {
    if (state.disposed) return;
    state.disposed = true;
    state.instances.clear();
    state.entry.users--;
    this.leases.delete(state);
    this.rebuild();
  }
  private prepare(entry: CatalogEntry): void {
    if (entry.users === 0 || this.scope.disposed) return;
    const core = this.deps.getCore();
    const serializer = this.deps.getSerializer();
    if (!core || !serializer) return;
    const binding = this.binding;
    const generation = this.scope.capture();
    for (const clip of entry.catalog.clips) {
      if (entry.ready.has(clip.id) || entry.pending.has(clip.id)) continue;
      const imageIds = new Set(
        [...clip.primitives, ...clip.reducedMotion.primitives].flatMap(
          (primitive) =>
            primitive.kind === 'stroke' || primitive.kind === 'roundedRect'
              ? []
              : primitive.variants.map((variant) => variant.imageId),
        ),
      );
      const images = entry.catalog.images.filter((image) =>
        imageIds.has(image.id),
      );
      const pending = Promise.all(
        images.map(async (image) => {
          try {
            return await this.deps.channel.ensurePushed(image.src);
          } catch (error) {
            throw new Error(
              `Animation image ${image.id} (${image.src}) failed`,
              { cause: error },
            );
          }
        }),
      )
        .then((ready) => {
          if (
            !this.scope.isCurrent(generation) ||
            binding !== this.binding ||
            entry.users === 0 ||
            core !== this.deps.getCore() ||
            serializer !== this.deps.getSerializer()
          )
            return;
          const failedImage = images.find((_, index) => !ready[index]);
          if (failedImage)
            throw new Error(
              `Animation image ${failedImage.id} (${failedImage.src}) unavailable`,
            );
          const bytes = encodeAnimationClip(clip, (id) => {
            const image = images.find((image) => image.id === id)!;
            return { ...image, assetId: serializer.resolveAssetId(image.src) };
          });
          core.registerAnimationClip(entry.ids.get(clip.id)!, bytes);
          entry.ready.add(clip.id);
          this.rebuild();
        })
        .catch((error) => {
          if (
            this.scope.isCurrent(generation) &&
            binding === this.binding &&
            entry.users > 0 &&
            core === this.deps.getCore() &&
            serializer === this.deps.getSerializer()
          )
            console.warn(
              'Canvas animation registration failed',
              {
                clipId: clip.id,
                sourceFingerprint: entry.catalog.sourceFingerprint,
              },
              error,
            );
        })
        .finally(() => {
          if (entry.pending.get(clip.id) === pending)
            entry.pending.delete(clip.id);
        });
      entry.pending.set(clip.id, pending);
    }
  }
  private rebuild(): void {
    const now = this.now();
    const next: CanvasAnimationSnapshotInstance[] = [];
    for (const lease of this.leases) {
      for (const accepted of lease.instances.values()) {
        if (!lease.entry.ready.has(accepted.value.clipId)) continue;
        next.push({
          ...accepted.value,
          instanceId: accepted.instanceId,
          clipId: lease.entry.ids.get(accepted.value.clipId)!,
          elapsedMs:
            accepted.elapsedMs + Math.max(0, now - accepted.acceptedAt),
        });
      }
    }
    if (next.length === 0 && this.current.length === 0) return;
    this.current = next;
    this.deps.markDirty();
  }
  private validate(value: CanvasAnimationInstance, entry: CatalogEntry): void {
    if (value.growthNodeId !== undefined) {
      if (this.deps.getCore()?.supportsFrameGrowth !== true)
        throw new Error('Renderer does not support frame growth');
      if (
        !value.growthNodeId ||
        value.placement.kind !== 'world' ||
        value.placementTransition
      )
        throw new Error('Frame growth requires a canonical world quad');
    }
    if (
      value.followNodeId !== undefined &&
      (!value.followNodeId || value.placement.kind !== 'world')
    )
      throw new Error('Animation follow requires a node and a world quad');
    if (value.placementTransition || value.tintFade) {
      if (!this.supportsInstanceTransitions)
        throw new Error(
          'Renderer does not support animation instance transitions',
        );
      validateAnimationInstanceTracks(value);
    }
    const placement = value.placement;
    const coordinates =
      placement.kind === 'world'
        ? placement.quad
        : [
            ...placement.worldAnchor,
            ...placement.offsetCssPx,
            ...placement.sizeCssPx,
            placement.rotation,
          ];
    if (
      !value.id ||
      !entry.ids.has(value.clipId) ||
      !Number.isInteger(value.generation) ||
      value.generation < 0 ||
      value.generation > 0xffffffff ||
      !Number.isFinite(value.elapsedMs) ||
      value.elapsedMs < 0 ||
      value.tints.length > 16 ||
      value.tints.some(
        (tint) => !Number.isInteger(tint) || tint < 0 || tint > 0xffffffff,
      ) ||
      coordinates.some((n) => !Number.isFinite(Math.fround(n)))
    )
      throw new Error('Invalid animation instance');
  }
}
