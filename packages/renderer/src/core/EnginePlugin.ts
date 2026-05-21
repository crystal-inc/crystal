// packages/renderer/src/core/EnginePlugin.ts
import type { Application, Container } from 'pixi.js';
import type { CanvasStateProvider, DirtyFlags } from '../types';
import type { KeyboardEmitter } from './KeyboardEmitter';
import type { PresenceProvider } from './PresenceProvider';
import type { TextEditingManager } from '../interactions/TextEditingManager';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { LocalScene } from '@repo/engine/scene';

export interface Disposable {
  destroy(): void;
}

export interface EnginePlugin extends Disposable {
  readonly name: string;
  init(context: EngineContext): void;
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
  textEditing: TextEditingManager | null;
  worldTransformCache: WorldTransformCache;
  /**
   * Ephemeral overlay scene. Always present — CanvasEngine constructs it on init().
   * NodeSyncRenderer reads the effective view through LocalScene's resolvers;
   * external consumers write to it from the host app. An empty LocalScene is a
   * pass-through (no ghosts, no overrides, no hides) so callers don't need to
   * special-case its presence.
   */
  localScene: LocalScene;
}
