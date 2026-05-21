// packages/renderer/src/core/EnginePlugin.ts
import type { Application, Container } from 'pixi.js';
import type { CanvasStateProvider, DirtyFlags } from '../types';
import type { KeyboardEmitter } from './KeyboardEmitter';
import type { PresenceProvider } from './PresenceProvider';
import type { WorldTransformCache } from '@repo/engine/geometry';

export interface Disposable {
  destroy(): void;
}

export interface EnginePlugin extends Disposable {
  readonly name: string;
  init(context: EngineContext): void;
  /**
   * Optional per-frame hook called from the engine's rAF loop AFTER
   * `rendering.render(dirty)`. Receives milliseconds since the previous
   * tick (0 on the very first frame). Used by renderers that need a
   * continuous timer independent of state changes (e.g. caret blink).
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
  textEditing: TextEditingShim | null;
  worldTransformCache: WorldTransformCache;
}
