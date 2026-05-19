import type { Graphics, Text } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import {
  attachContainerLabel,
  drawRoundedRect,
  insetRadii,
  syncContainerLabel,
  syncContainerLabelViewport,
} from './helpers';
import { CONTAINER_LABEL_COLOR } from '../config';
import { ClipRegion } from '../traits/ClipRegion';
import { DashedBorder } from '../traits/DashedBorder';

export class FrameShape extends BaseShape {
  private clipRegion: ClipRegion;
  private dashedBorder: DashedBorder;
  private label: Text;

  get childContainer() {
    return this.clipRegion.childContainer;
  }

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);

    this.clipRegion = new ClipRegion(this.container);
    this.dashedBorder = new DashedBorder(this.container);
    this.label = attachContainerLabel(this.container, node);
  }

  override isViewportScaleDependent(): boolean {
    return true;
  }

  protected onCreate(): void {
    this.redraw();
    this.clipRegion.updateClip(this.node);
    this.dashedBorder.update(this.node, this.context.state.getGraph());
    syncContainerLabel(this.label, this.node);
    syncContainerLabelViewport(this.label, this.context.state.getViewport().scale);
  }

  protected onUpdate(): void {
    this.redraw();
    this.clipRegion.updateClip(this.node);
    this.dashedBorder.update(this.node, this.context.state.getGraph());
    syncContainerLabel(this.label, this.node);
    syncContainerLabelViewport(this.label, this.context.state.getViewport().scale);
  }

  setLabelSelected(selected: boolean): void {
    const color = selected
      ? this.context.state.getTheme().selectionColor
      : CONTAINER_LABEL_COLOR;
    this.label.style.fill = color;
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
