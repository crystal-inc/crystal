import { Container, Graphics } from 'pixi.js';
import type { ArrowNode } from '../../../../types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

const POINTER_LENGTH = 10;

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
  const x1 = tipX - POINTER_LENGTH * Math.cos(angle - Math.PI / 6);
  const y1 = tipY - POINTER_LENGTH * Math.sin(angle - Math.PI / 6);
  const x2 = tipX - POINTER_LENGTH * Math.cos(angle + Math.PI / 6);
  const y2 = tipY - POINTER_LENGTH * Math.sin(angle + Math.PI / 6);

  graphics.moveTo(tipX, tipY);
  graphics.lineTo(x1, y1);
  graphics.moveTo(tipX, tipY);
  graphics.lineTo(x2, y2);
  graphics.stroke({ color, width: 2, alpha });
}

function drawArrow(graphics: Graphics, node: ArrowNode): void {
  graphics.clear();
  const stroke = node.styles.strokes.find((s) => s.visible);
  const color = stroke?.color ?? '#000000';
  const width = stroke?.width ?? 1;
  const alpha = stroke?.opacity ?? 1;
  const points = node.properties.points;

  if (points.length < 2) return;

  graphics.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    graphics.lineTo(points[i][0], points[i][1]);
  }
  graphics.stroke({ color, width, alpha });

  if (node.properties.endArrowhead === 'arrow') {
    const last = points[points.length - 1];
    const prev = points[points.length - 2];
    drawArrowhead(graphics, last[0], last[1], prev[0], prev[1], color, alpha);
  }
  if (node.properties.startArrowhead === 'arrow') {
    const first = points[0];
    const second = points[1];
    drawArrowhead(graphics, first[0], first[1], second[0], second[1], color, alpha);
  }
}

export function createArrow(node: ArrowNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const graphics = new Graphics();
  drawArrow(graphics, node);
  container.addChild(graphics);

  return { displayObject: container, type: 'arrow', parentId: node.parentId, graphics };
}

export function updateArrow(entry: DisplayObjectEntry, node: ArrowNode): void {
  entry.displayObject.position.set(node.x, node.y);
  entry.displayObject.rotation = (node.rotation * Math.PI) / 180;
  entry.displayObject.alpha = node.opacity;
  entry.displayObject.visible = node.visible;

  if (entry.graphics) {
    drawArrow(entry.graphics, node);
  }
}
