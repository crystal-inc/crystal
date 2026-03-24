import { screenToWorld } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import type { CanvasInteraction } from '../CanvasInteraction';
import { CornerRadiusInteraction } from '../gestures/CornerRadiusInteraction';
import { TransformInteraction } from '../gestures/TransformInteraction';
import { NodeDragInteraction } from '../gestures/NodeDragInteraction';
import { MarqueeInteraction } from '../gestures/MarqueeInteraction';
import type { MarqueeState } from '../gestures/MarqueeInteraction';

export class SelectionHandler extends BaseInputHandler {
  readonly name = 'selection';
  readonly priority = 50;
  private interactions: CanvasInteraction[] = [];
  private activeInteraction: CanvasInteraction | null = null;
  private transformInteraction!: TransformInteraction;
  private marqueeInteraction!: MarqueeInteraction;

  isActiveInMode(mode: InteractionMode): boolean { return mode === 'select'; }

  init(context: EngineContext): void {
    super.init(context);
    this.marqueeInteraction = new MarqueeInteraction(context);
    this.transformInteraction = new TransformInteraction(context);
    this.interactions = [
      new CornerRadiusInteraction(context),
      this.transformInteraction,
      new NodeDragInteraction(context),
      this.marqueeInteraction,
    ];
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    // SelectionHandler always handles in select mode
    return true;
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    for (const interaction of this.interactions) {
      if (interaction.onPointerDown(event, worldPoint, canvasRect)) {
        this.activeInteraction = interaction;
        return;
      }
    }
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    if (this.activeInteraction) {
      this.activeInteraction.onPointerMove(event, worldPoint, canvasRect);
      return;
    }
    // No active interaction — update hover cursors
    for (const interaction of this.interactions) {
      interaction.onHover?.(event, canvasRect);
    }
  }

  onPointerUp(event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.activeInteraction?.onPointerUp(event);
    this.activeInteraction = null;
  }

  get marquee(): MarqueeState | null {
    return this.marqueeInteraction?.getState() ?? null;
  }

  get isTransforming(): boolean {
    return this.transformInteraction?.isActive ?? false;
  }

  destroy(): void {
    this.interactions.forEach((i) => i.destroy());
    this.activeInteraction = null;
  }
}
