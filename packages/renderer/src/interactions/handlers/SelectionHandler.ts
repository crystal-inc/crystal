import { screenToWorld } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import type { CanvasInteraction } from '../CanvasInteraction';
import { PathEditInteraction } from '../gestures/PathEditInteraction';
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
  private lastClickTime = 0;
  private lastClickNodeId: string | null = null;

  isActiveInMode(mode: InteractionMode): boolean { return mode === 'select' || mode === 'pathEdit'; }

  init(context: EngineContext): void {
    super.init(context);
    this.marqueeInteraction = new MarqueeInteraction(context);
    this.transformInteraction = new TransformInteraction(context);
    this.interactions = [
      new PathEditInteraction(context),
      new CornerRadiusInteraction(context),
      this.transformInteraction,
      new NodeDragInteraction(context),
      this.marqueeInteraction,
    ];
  }

  canHandle(event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return event.button === 0;
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    // Double-click detection for path edit mode
    const now = Date.now();
    const hitNodeId = this.findNodeAtPoint(worldPoint);
    if (hitNodeId && hitNodeId === this.lastClickNodeId && now - this.lastClickTime < 300) {
      const node = this.context.state.getScene().nodes.get(hitNodeId);
      if (node && hasComponent(node, 'path')) {
        this.context.state.setEditingPathId(hitNodeId);
        this.lastClickTime = 0;
        this.lastClickNodeId = null;
        return;
      }
    }
    this.lastClickTime = now;
    this.lastClickNodeId = hitNodeId;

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

  private findNodeAtPoint(worldPoint: { x: number; y: number }): string | null {
    const { nodes } = this.context.state.getScene();
    for (const [id, node] of nodes) {
      const t = node.components.transform;
      if (worldPoint.x >= t.x && worldPoint.x <= t.x + t.width &&
          worldPoint.y >= t.y && worldPoint.y <= t.y + t.height) {
        return id;
      }
    }
    return null;
  }

  destroy(): void {
    this.interactions.forEach((i) => i.destroy());
    this.activeInteraction = null;
  }
}
