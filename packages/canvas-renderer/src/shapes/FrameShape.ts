import { Graphics, Text } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawRoundedRect, insetRadii } from './helpers';
import { ClipRegion } from '../traits/ClipRegion';

const FRAME_LABEL_OFFSET_Y = -20;
const FRAME_LABEL_FONT_SIZE = 12;
const FRAME_LABEL_COLOR = '#999999';

export class FrameShape extends BaseShape {
  private label: Text;
  private clipRegion: ClipRegion;

  get childContainer() {
    return this.clipRegion.childContainer;
  }

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);

    this.label = new Text({
      text: node.name,
      style: {
        fontSize: FRAME_LABEL_FONT_SIZE,
        fill: FRAME_LABEL_COLOR,
        fontFamily: 'Inter, sans-serif',
      },
    });
    this.label.y = FRAME_LABEL_OFFSET_Y;
    this.container.addChild(this.label);

    this.clipRegion = new ClipRegion(this.container);
  }

  protected onCreate(): void {
    this.redraw();
    this.clipRegion.updateClip(this.node);
  }

  protected onUpdate(): void {
    this.label.text = this.node.name;
    this.redraw();
    this.clipRegion.updateClip(this.node);
  }

  protected onDestroy(): void {
    this.clipRegion.destroy();
  }

  protected drawShape(g: Graphics, inset = 0): void {
    if (inset === 0) {
      const { width, height } = this.node.components.transform;
      const cr = this.node.components.cornerRadius?.cornerRadius ?? 0;
      drawRoundedRect(g, 0, 0, width, height, cr);
    } else {
      const { width, height } = this.node.components.transform;
      const cr = this.node.components.cornerRadius?.cornerRadius ?? 0;
      drawRoundedRect(
        g,
        inset,
        inset,
        width - inset * 2,
        height - inset * 2,
        insetRadii(cr, inset),
      );
    }
  }
}
