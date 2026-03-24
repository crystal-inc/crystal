import type { EngineContext } from '../core/EnginePlugin';
import type { Point } from '@repo/engine/geometry';

export interface CanvasInteraction {
  onPointerDown(event: PointerEvent, worldPoint: Point, canvasRect: DOMRect): boolean;
  onPointerMove(event: PointerEvent, worldPoint: Point, canvasRect: DOMRect): void;
  onPointerUp(event: PointerEvent): void;
  onHover?(event: PointerEvent, canvasRect: DOMRect): void;
  destroy(): void;
}
