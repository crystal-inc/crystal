import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';

export class LineShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  // Lines don't have fills — only strokes
  protected redraw(): void {
    this.graphics.clear();
    this.drawStrokes();
  }

  protected drawShape(g: Graphics, _inset = 0): void {
    const points = this.node.components.points?.points ?? [];
    if (points.length < 2) return;
    const first = points[0]!;
    g.moveTo(first[0], first[1]);
    for (let i = 1; i < points.length; i++) {
      const pt = points[i]!;
      g.lineTo(pt[0], pt[1]);
    }
  }
}
