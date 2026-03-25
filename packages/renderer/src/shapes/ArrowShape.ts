import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { rgbaToPixi } from '@repo/engine';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';

const ARROWHEAD_LENGTH = 10;
const ARROWHEAD_ANGLE = Math.PI / 6;

function drawArrowhead(
  graphics: Graphics,
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  color: number,
  alpha: number,
): void {
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const x1 = tipX - ARROWHEAD_LENGTH * Math.cos(angle - ARROWHEAD_ANGLE);
  const y1 = tipY - ARROWHEAD_LENGTH * Math.sin(angle - ARROWHEAD_ANGLE);
  const x2 = tipX - ARROWHEAD_LENGTH * Math.cos(angle + ARROWHEAD_ANGLE);
  const y2 = tipY - ARROWHEAD_LENGTH * Math.sin(angle + ARROWHEAD_ANGLE);

  graphics.moveTo(tipX, tipY);
  graphics.lineTo(x1, y1);
  graphics.moveTo(tipX, tipY);
  graphics.lineTo(x2, y2);
  graphics.stroke({ color, width: 2, alpha });
}

export class ArrowShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  // Arrows don't have fills — only strokes with arrowheads
  protected redraw(): void {
    this.graphics.clear();
    this.drawArrow();
  }

  private drawArrow(): void {
    const points = this.node.components.points?.points ?? [];
    if (points.length < 2) return;
    const strokes = this.node.components.strokes?.strokes ?? [];
    const arrowheads = this.node.components.arrowheads!;

    for (const stroke of strokes) {
      if (!stroke.visible) continue;
      const { paint } = stroke;
      if (paint.type !== 'solid') continue;
      const pixiColor = rgbaToPixi(paint.color);
      const alpha = paint.color.a * stroke.opacity;
      const firstPt = points[0]!;
      this.graphics.moveTo(firstPt[0], firstPt[1]);
      for (let i = 1; i < points.length; i++) {
        const pt = points[i]!;
        this.graphics.lineTo(pt[0], pt[1]);
      }
      this.graphics.stroke({ color: pixiColor, width: stroke.width, alpha });

      if (arrowheads.endArrowhead === 'arrow') {
        const last = points[points.length - 1]!;
        const prev = points[points.length - 2]!;
        drawArrowhead(this.graphics, last[0], last[1], prev[0], prev[1], pixiColor, alpha);
      }
      if (arrowheads.startArrowhead === 'arrow') {
        const first = points[0]!;
        const second = points[1]!;
        drawArrowhead(this.graphics, first[0], first[1], second[0], second[1], pixiColor, alpha);
      }
    }
  }

  protected drawShape(_g: Graphics, _inset?: number): void {
    // Unused — arrow drawing is handled by drawArrow()
  }
}
