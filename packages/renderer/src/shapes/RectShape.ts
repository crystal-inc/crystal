import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawNodeRect, drawRoundedRect, insetRadii } from './helpers';

export class RectShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  protected drawShape(g: Graphics, inset = 0): void {
    if (inset === 0) {
      drawNodeRect(g, this.node);
    } else {
      const { width, height } = this.node.components.transform;
      const cr = this.node.components.cornerRadius?.cornerRadius ?? 0;
      const cs = this.node.components.cornerSmoothing?.cornerSmoothing ?? 0;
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
