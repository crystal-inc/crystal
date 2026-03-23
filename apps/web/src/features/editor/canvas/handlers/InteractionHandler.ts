import { Container } from 'pixi.js';
import { getWorldPoint } from '@/utils/coordinateTransform';
import type { DirtyTracker } from '../systems/DirtyTracker';
import type { CursorManager } from '../systems/CursorManager';
import type { NodeRegistry } from '../renderers/NodeRegistry';
import type { SelectionRenderer } from '../renderers/SelectionRenderer';
import type { CornerRadiusRenderer } from '../renderers/CornerRadiusRenderer';
import type { CanvasInteraction, HandlerContext } from './interactions/CanvasInteraction';
import { CornerRadiusInteraction } from './interactions/CornerRadiusInteraction';
import { TransformInteraction } from './interactions/TransformInteraction';
import { NodeDragInteraction } from './interactions/NodeDragInteraction';
import { MarqueeInteraction } from './interactions/MarqueeInteraction';
import type { MarqueeState } from './interactions/MarqueeInteraction';
import { KeyboardInteraction } from './interactions/KeyboardInteraction';

export class InteractionHandler {
  private readonly interactions: CanvasInteraction[];
  private readonly keyboard: KeyboardInteraction;
  private readonly marqueeInteraction: MarqueeInteraction;
  private readonly transformInteraction: TransformInteraction;
  private active: CanvasInteraction | null = null;

  constructor(
    contentLayer: Container,
    registry: NodeRegistry,
    dirtyTracker: DirtyTracker,
    selectionRenderer: SelectionRenderer,
    cornerRadiusRenderer: CornerRadiusRenderer,
    cursorManager: CursorManager,
  ) {
    const ctx: HandlerContext = {
      dirtyTracker,
      registry,
      contentLayer,
      selectionRenderer,
      cornerRadiusRenderer,
      cursorManager,
    };
    this.marqueeInteraction = new MarqueeInteraction(ctx);
    this.transformInteraction = new TransformInteraction(ctx);
    // Order matters: CornerRadius → Transform → NodeDrag → Marquee (fallback).
    this.interactions = [
      new CornerRadiusInteraction(ctx),
      this.transformInteraction,
      new NodeDragInteraction(ctx),
      this.marqueeInteraction,
    ];
    this.keyboard = new KeyboardInteraction();
  }

  get marquee(): MarqueeState | null {
    return this.marqueeInteraction.getState();
  }

  /** True when a transform (resize/scale/rotate) interaction is active. */
  get isTransforming(): boolean {
    return this.transformInteraction.isActive;
  }

  onPointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    const worldPoint = getWorldPoint(e.clientX, e.clientY, canvasRect);
    for (const interaction of this.interactions) {
      if (interaction.onPointerDown(e, worldPoint, canvasRect)) {
        this.active = interaction;
        return;
      }
    }
  }

  onPointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    if (this.active) {
      const worldPoint = getWorldPoint(e.clientX, e.clientY, canvasRect);
      this.active.onPointerMove(e, worldPoint, canvasRect);
      return;
    }
    // No active interaction — update hover cursors
    for (const interaction of this.interactions) {
      interaction.onHover?.(e, canvasRect);
    }
  }

  onPointerUp(e: PointerEvent): void {
    this.active?.onPointerUp(e);
    this.active = null;
  }

  destroy(): void {
    this.interactions.forEach((i) => i.destroy());
    this.keyboard.destroy();
    this.active = null;
  }
}
