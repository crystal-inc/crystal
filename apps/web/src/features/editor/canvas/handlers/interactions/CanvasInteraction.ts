/**
 * Contract for a single canvas interaction (drag, marquee, resize, …).
 *
 * The router (InteractionHandler) calls onPointerDown on each registered
 * interaction in order. The first one to return true claims the gesture and
 * receives all subsequent move/up events exclusively. Returning false passes
 * the event to the next interaction in the list.
 */
import type { Container } from 'pixi.js';
import type { Point } from '@repo/engine/geometry';
import type { DirtyTracker } from '../../systems/DirtyTracker';
import type { NodeRegistry } from '../../renderers/NodeRegistry';
import type { SelectionRenderer } from '../../renderers/SelectionRenderer';
import type { CornerRadiusRenderer } from '../../renderers/CornerRadiusRenderer';
import type { CursorManager } from '../../systems/CursorManager';

export interface HandlerContext {
  dirtyTracker: DirtyTracker;
  registry: NodeRegistry;
  contentLayer: Container;
  selectionRenderer: SelectionRenderer;
  cornerRadiusRenderer: CornerRadiusRenderer;
  cursorManager: CursorManager;
}

export interface CanvasInteraction {
  /**
   * Called on pointer down. Returns true if this interaction claims the gesture —
   * the router stops iterating and routes subsequent move/up events here.
   */
  onPointerDown(e: PointerEvent, worldPoint: Point, canvasRect: DOMRect): boolean;
  onPointerMove(e: PointerEvent, worldPoint: Point, canvasRect: DOMRect): void;
  onPointerUp(e: PointerEvent): void;
  /** Called every pointermove when this interaction is NOT active. For hover cursors. */
  onHover?(e: PointerEvent, canvasRect: DOMRect): void;
  destroy(): void;
}
