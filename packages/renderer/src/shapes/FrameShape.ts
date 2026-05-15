import { Graphics, Text } from 'pixi.js';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawRoundedRect, insetRadii } from './helpers';
import { ClipRegion } from '../traits/ClipRegion';
import { DashedBorder } from '../traits/DashedBorder';
import {
  CONTAINER_LABEL_OFFSET_Y,
  CONTAINER_LABEL_FONT_SIZE,
  CONTAINER_LABEL_COLOR,
} from '../config';

export class FrameShape extends BaseShape {
  private label: Text;
  private clipRegion: ClipRegion;
  private dashedBorder: DashedBorder;

  get childContainer() {
    return this.clipRegion.childContainer;
  }

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);

    this.label = new Text({
      text: node.name,
      style: {
        fontSize: CONTAINER_LABEL_FONT_SIZE,
        fill: CONTAINER_LABEL_COLOR,
        fontFamily: 'Inter, sans-serif',
      },
    });
    this.label.y = CONTAINER_LABEL_OFFSET_Y;
    this.container.addChild(this.label);

    this.clipRegion = new ClipRegion(this.container);
    this.dashedBorder = new DashedBorder(this.container);
  }

  protected onCreate(): void {
    this.label.text = this.node.name;
    this.label.visible = !hasComponent(this.node, 'componentSet');
    this.redraw();
    this.clipRegion.updateClip(this.node);
    this.dashedBorder.update(this.node, this.context.state.getGraph());
  }

  protected onUpdate(): void {
    this.label.text = this.node.name;
    this.label.visible = !hasComponent(this.node, 'componentSet');
    this.redraw();
    this.clipRegion.updateClip(this.node);
    this.dashedBorder.update(this.node, this.context.state.getGraph());
  }

  protected onDestroy(): void {
    // ClipRegion's children (childContainer + mask) and DashedBorder's graphics
    // are part of this.container, so they'll be destroyed by BaseShape.destroy's
    // container.destroy({children:true}). We only need to unlink the mask
    // reference to prevent PixiJS from trying to use a destroyed Graphics as a
    // mask during the destroy chain.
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
