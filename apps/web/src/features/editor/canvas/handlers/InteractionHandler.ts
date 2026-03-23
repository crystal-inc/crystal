import { Container } from 'pixi.js';
import { getWorldPoint } from '@/utils/coordinateTransform';
import type { DirtyTracker } from '../systems/DirtyTracker';
import type { NodeRegistry } from '../renderers/NodeRegistry';
import type { CanvasInteraction, HandlerContext } from './interactions/CanvasInteraction';
import { NodeDragInteraction } from './interactions/NodeDragInteraction';
import { MarqueeInteraction } from './interactions/MarqueeInteraction';
import type { MarqueeState } from './interactions/MarqueeInteraction';
import { KeyboardInteraction } from './interactions/KeyboardInteraction';

export class InteractionHandler {
  private readonly interactions: CanvasInteraction[];
  private readonly keyboard: KeyboardInteraction;
  private readonly marqueeInteraction: MarqueeInteraction;
  private active: CanvasInteraction | null = null;

  constructor(contentLayer: Container, registry: NodeRegistry, dirtyTracker: DirtyTracker) {
    const ctx: HandlerContext = { dirtyTracker, registry, contentLayer };
    this.marqueeInteraction = new MarqueeInteraction(ctx);
    // Order matters: NodeDrag is tried first. If it returns false (no node hit),
    // Marquee takes over. Future interactions (Resize, Rotate, Pan…) slot in here.
    this.interactions = [
      new NodeDragInteraction(ctx),
      this.marqueeInteraction,
    ];
    this.keyboard = new KeyboardInteraction();
  }

  get marquee(): MarqueeState | null {
    return this.marqueeInteraction.getState();
  }

  onPointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    const worldPoint = getWorldPoint(e.clientX, e.clientY, canvasRect);
    for (const interaction of this.interactions) {
      if (interaction.onPointerDown(e, worldPoint)) {
        this.active = interaction;
        return;
      }
    }
  }

  onPointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    const worldPoint = getWorldPoint(e.clientX, e.clientY, canvasRect);
    this.active?.onPointerMove(e, worldPoint);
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
