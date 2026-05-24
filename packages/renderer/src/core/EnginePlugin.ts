// packages/renderer/src/core/EnginePlugin.ts
import type { Application, Container } from 'pixi.js';
import type { CanvasStateProvider, DirtyFlags } from '../types';
import type { KeyboardEmitter } from './KeyboardEmitter';
import type { PresenceProvider } from './PresenceProvider';
import type { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import type { LocalScene } from '@repo/engine/scene';
import type { LodFlags } from './lod';

export interface Disposable {
  destroy(): void;
}

export interface EnginePlugin extends Disposable {
  readonly name: string;
  init(context: EngineContext): void;
}

/**
 * Minimal interface for the text-editing subsystem as seen by renderer plugins.
 * Text editing is handled by the PM EditorView overlay in apps/web; this shim
 * exposes the subset of methods renderer plugins need without coupling them
 * to a specific editing implementation.
 */
export interface TextEditingShim {
  enterEditing(nodeId: string): void;
  exitEditing(): void;
  destroy(): void;
}

export interface EngineContext {
  app: Application;
  canvas: HTMLCanvasElement;
  layers: {
    background: Container;
    content: Container;
    ui: Container;
  };
  state: CanvasStateProvider;
  presence: PresenceProvider;
  keyboard: KeyboardEmitter;
  dirtyTracker: { flush(): DirtyFlags; markAll(): void; markNode(id: string): void };
  getPlugin<T>(name: string): T | undefined;
  requestRender: () => void;
  textEditing: TextEditingShim | null;
  worldTransformCache: WorldTransformCache;
  /**
   * R-tree of node visual AABBs in world space, kept in step with the scene by
   * `SpatialIndexSystem`. Plugins query it for viewport culling, marquee
   * selection, and hit-test candidate filtering — O(log n + k) instead of an
   * O(n) brute-force scan over every node.
   */
  spatialIndex: SpatialIndex;
  /**
   * Ephemeral overlay scene. Always present — CanvasEngine constructs it on init().
   * NodeSyncRenderer reads the effective view through LocalScene's resolvers;
   * external consumers write to it from the host app. An empty LocalScene is a
   * pass-through (no ghosts, no overrides, no hides) so callers don't need to
   * special-case its presence.
   */
  localScene: LocalScene;
  /**
   * Current level-of-detail flags, derived from a quantized viewport zoom by
   * `LodSystem` (with hysteresis). Mutated IN PLACE by `LodSystem` on a zoom
   * step change — shapes + renderers read it at redraw time, so they always see
   * the live flags. Constructed all-on (`FULL_DETAIL`) at scale 1. A step
   * change triggers `dirtyTracker.markAll()` so dependent work re-runs (Phase 2
   * culling bounds that to visible nodes).
   */
  lodFlags: LodFlags;
}
