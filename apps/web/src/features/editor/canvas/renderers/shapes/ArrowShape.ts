import { Container, Graphics } from 'pixi.js';
import type { ArrowNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { setupContainer, updateContainer } from './drawStyles';

const ARROWHEAD_LENGTH = 10;
const ARROWHEAD_ANGLE = Math.PI / 6;

function drawArrowhead(
  graphics: Graphics,
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  color: string,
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

function drawArrow(graphics: Graphics, node: ArrowNode): void {
  graphics.clear();
  const points = node.properties.points;
  if (points.length < 2) return;

  for (const stroke of node.styles.strokes) {
    if (!stroke.visible) continue;
    graphics.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      graphics.lineTo(points[i][0], points[i][1]);
    }
    graphics.stroke({ color: stroke.color, width: stroke.width, alpha: stroke.opacity });

    if (node.properties.endArrowhead === 'arrow') {
      const last = points[points.length - 1];
      const prev = points[points.length - 2];
      drawArrowhead(graphics, last[0], last[1], prev[0], prev[1], stroke.color, stroke.opacity);
    }
    if (node.properties.startArrowhead === 'arrow') {
      const first = points[0];
      const second = points[1];
      drawArrowhead(graphics, first[0], first[1], second[0], second[1], stroke.color, stroke.opacity);
    }
  }
}

export function createArrow(node: ArrowNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawArrow(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.styles.effects, node);

  return { displayObject: container, type: 'arrow', parentId: node.parentId, graphics };
}

export function updateArrow(entry: DisplayObjectEntry, node: ArrowNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawArrow(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
