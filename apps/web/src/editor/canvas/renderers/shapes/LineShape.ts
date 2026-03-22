import { Container, Graphics } from 'pixi.js';
import type { LineNode } from '../../../../types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

function drawLine(graphics: Graphics, node: LineNode): void {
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
}

export function createLine(node: LineNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const graphics = new Graphics();
  drawLine(graphics, node);
  container.addChild(graphics);

  return { displayObject: container, type: 'line', parentId: node.parentId, graphics };
}

export function updateLine(entry: DisplayObjectEntry, node: LineNode): void {
  entry.displayObject.position.set(node.x, node.y);
  entry.displayObject.rotation = (node.rotation * Math.PI) / 180;
  entry.displayObject.alpha = node.opacity;
  entry.displayObject.visible = node.visible;

  if (entry.graphics) {
    drawLine(entry.graphics, node);
  }
}
