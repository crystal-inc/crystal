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
  /**
   * Typed against the render-AGNOSTIC {@link SharedEngineContext} so systems +
   * interaction handlers (which never touch Pixi) register + run under BOTH the
   * PixiJS `CanvasEngine` and the forked `RenderCoreCanvasEngine`. PixiJS-only
   * `rendering/` plugins (`BaseRenderer`) narrow this to the full
   * {@link EngineContext} in their override — TS class methods are bivariant, so
   * a renderer that reads `context.app` / `context.layers` is sound because the
   * PixiJS engine always passes the full context to the rendering layer.
   */
  init(context: SharedEngineContext): void;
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

/**
 * The render-AGNOSTIC slice of the engine context — every field a system or
 * interaction handler reads. Deliberately Pixi-FREE: hit-testing goes through
 * the engine `spatialIndex`, presence/state/keyboard/dirty are all backend-
 * neutral. Both the PixiJS `EngineContext` (which extends it with the Pixi
 * `app` + display-list `layers`) AND the forked `RenderCoreCanvasEngine`'s
 * context satisfy this, so the SAME systems + handlers register + run verbatim
 * under either renderer.
 *
 * Systems (`EngineSystem.init`) and interaction handlers (`InputHandler.init`)
 * are typed against THIS, not `EngineContext`. The PixiJS-only `rendering/`
 * layer (`BaseRenderer.init`) is typed against the full `EngineContext` because
 * its plugins build Pixi display objects off `app` / `layers` — the fork omits
 * that layer entirely (render-core paints from the delta + chrome + presence).
 */
export interface SharedEngineContext {
  canvas: HTMLCanvasElement;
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

/**
 * The full PixiJS engine context — the render-agnostic shared fields plus the
 * Pixi `Application` + the three display-list `layers`. Only the PixiJS
 * `CanvasEngine` builds this; only the `rendering/` layer + the two Pixi-coupled
 * plugins (`ViewportManager` via `layers.content`, `EyedropperHandler` via
 * `app.renderer.extract`) read the Pixi fields. Unchanged by the flip.
 */
export interface EngineContext extends SharedEngineContext {
  app: Application;
  layers: {
    background: Container;
    content: Container;
    ui: Container;
  };
}
