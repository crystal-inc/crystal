// packages/canvas-renderer/src/rendering/helpers/SizeLabel.ts
import { Graphics, Text, TextStyle } from 'pixi.js';
import type { EngineContext } from '../../core/EnginePlugin';
import {
  SIZE_LABEL_OFFSET_Y,
  SIZE_LABEL_FONT_SIZE,
  SIZE_LABEL_BG_PADDING_X,
  SIZE_LABEL_BG_PADDING_Y,
  SIZE_LABEL_BG_RADIUS,
} from '../../config';

export class SizeLabel {
  readonly graphics = new Graphics();
  readonly text: Text;
  private context!: EngineContext;

  constructor() {
    this.text = new Text({
      text: '',
      style: new TextStyle({
        fontSize: SIZE_LABEL_FONT_SIZE,
        fill: '#ffffff',
        fontFamily: 'Inter, sans-serif',
      }),
    });
    this.text.visible = false;
  }

  init(context: EngineContext): void {
    this.context = context;
  }

  update(bottomCenterX: number, bottomY: number, w: number, h: number): void {
    this.graphics.clear();
    this.text.visible = true;
    this.text.text = `${Math.round(w)} × ${Math.round(h)}`;

    const { selectionColor } = this.context.state.getTheme();
    const textW = this.text.width;
    const textH = this.text.height;
    const bgW = textW + SIZE_LABEL_BG_PADDING_X * 2;
    const bgH = textH + SIZE_LABEL_BG_PADDING_Y * 2;
    const bgX = bottomCenterX - bgW / 2;
    const bgY = bottomY + SIZE_LABEL_OFFSET_Y;

    this.graphics.roundRect(bgX, bgY, bgW, bgH, SIZE_LABEL_BG_RADIUS);
    this.graphics.fill({ color: selectionColor });

    this.text.x = bgX + SIZE_LABEL_BG_PADDING_X;
    this.text.y = bgY + SIZE_LABEL_BG_PADDING_Y;
  }

  hide(): void {
    this.graphics.clear();
    this.text.visible = false;
  }

  destroy(): void {
    this.graphics.destroy();
    this.text.destroy();
  }
}
