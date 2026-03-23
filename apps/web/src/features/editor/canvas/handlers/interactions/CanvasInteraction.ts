/**
 * Contract for a single canvas interaction (drag, marquee, resize, …).
 *
 * The router (InteractionHandler) calls onPointerDown on each registered
 * interaction in order. The first one to return true claims the gesture and
 * receives all subsequent move/up events exclusively. Returning false passes
 * the event to the next interaction in the list.
 */
import type { Container } from 'pixi.js';
import type { Point } from '@/types/geometry';
import type { DirtyTracker } from '../../systems/DirtyTracker';
import type { NodeRegistry } from '../../renderers/NodeRegistry';

export interface HandlerContext {
  dirtyTracker: DirtyTracker;
  registry: NodeRegistry;
  contentLayer: Container;
}

export interface CanvasInteraction {
  /**
   * Called on pointer down. Returns true if this interaction claims the gesture —
   * the router stops iterating and routes subsequent move/up events here.
   */
  onPointerDown(e: PointerEvent, worldPoint: Point): boolean;
  onPointerMove(e: PointerEvent, worldPoint: Point): void;
  onPointerUp(e: PointerEvent): void;
  destroy(): void;
}
