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
}

/**
 * Minimal interface for the text-editing subsystem as seen by renderer plugins.
 * Phase 7 will delete TextEditingManager and replace this shim with the PM
 * overlay surface — callers only need to update the implementation, not the
 * call sites.
 */
export interface TextEditingShim {
  enterEditing(nodeId: string): void;
  exitEditing(): void;
  handlePointerDown(worldX: number, worldY: number): void;
  handlePointerDrag(worldX: number, worldY: number): void;
  handlePointerUp(): void;
  handleDoubleClickWord(worldX: number, worldY: number): void;
  handleTripleClick(worldX: number, worldY: number): void;
  pollAutoResize(dirtyNodeIds: Set<string>): void;
  resizeToFit(nodeId: string): void;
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
