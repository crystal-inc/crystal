import { Container, Graphics } from 'pixi.js';
import type { LineNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { setupContainer, updateContainer } from './drawStyles';

function drawLine(graphics: Graphics, node: LineNode): void {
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
  }
}

export function createLine(node: LineNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawLine(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.styles.effects, node);

  return { displayObject: container, type: 'line', parentId: node.parentId, graphics };
}

export function updateLine(entry: DisplayObjectEntry, node: LineNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawLine(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
