import type { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawRoundedRect, insetRadii } from './helpers';
import { ClipRegion } from '../traits/ClipRegion';
import { DashedBorder } from '../traits/DashedBorder';

export class FrameShape extends BaseShape {
  private clipRegion: ClipRegion;
  private dashedBorder: DashedBorder;

  get childContainer() {
    return this.clipRegion.childContainer;
  }

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.clipRegion = new ClipRegion(this.container);
    this.dashedBorder = new DashedBorder(this.container);
  }

  protected onCreate(): void {
    this.redraw();
    this.clipRegion.updateClip(this.node);
    this.dashedBorder.update(this.node, this.context.state.getGraph());
  }

  protected onUpdate(): void {
    this.redraw();
    this.clipRegion.updateClip(this.node);
    this.dashedBorder.update(this.node, this.context.state.getGraph());
  }

  protected onDestroy(): void {
    this.clipRegion.detachMask();
  }

  protected drawShape(g: Graphics, inset = 0): void {
    const { width, height } = this.node.components.transform;
    const cr = this.node.components.cornerRadius?.cornerRadius ?? 0;
    const cs = this.node.components.cornerSmoothing?.cornerSmoothing ?? 0;
    if (inset === 0) {
      drawRoundedRect(g, 0, 0, width, height, cr, cs);
    } else {
      drawRoundedRect(
        g,
        inset,
        inset,
        width - inset * 2,
        height - inset * 2,
        insetRadii(cr, inset),
        cs,
      );
    }
  }
}
