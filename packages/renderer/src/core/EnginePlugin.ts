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
  /**
   * Optional per-frame timer. Called once per rAF frame AFTER render(dirty),
   * with the milliseconds elapsed since the previous frame (0 on the very
   * first frame). Renders are state-driven and skip idle frames, so a plugin
   * that needs continuous animation (e.g. caret blink, shimmer) must call
   * `ctx.requestAnimation()` from here every frame to keep the loop warm.
   */
  tick?(deltaMs: number): void;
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
  /**
   * Request the rAF loop run the next frame even when the scene is otherwise
   * idle (dirty.isEmpty). Animating plugins call this from `tick(deltaMs)`
   * every frame while active; the flag is consumed once per frame so when no
   * plugin re-requests, idle frames stay as cheap as before (no busy-spin).
   */
  requestAnimation: () => void;
  textEditing: TextEditingShim | null;
  worldTransformCache: WorldTransformCache;
  /**
   * R-tree of node visual AABBs in world space, kept in step with the scene by
   * `SpatialIndexSystem`. Plugins query it for hit-test candidate filtering
   * (SelectionHandler / NodeDragInteraction) — O(log n + k) instead of an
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
   * change triggers `dirtyTracker.markAll()` so dependent work re-runs.
   */
  lodFlags: LodFlags;
}
