import { Container, Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { setupContainer, updateContainer } from './drawStyles';

function drawLine(graphics: Graphics, node: BaseNode): void {
  graphics.clear();
  const points = node.components.points!.points;
  if (points.length < 2) return;
  const strokes = node.components.strokes?.strokes ?? [];

  for (const stroke of strokes) {
    if (!stroke.visible) continue;
    graphics.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      graphics.lineTo(points[i][0], points[i][1]);
    }
    graphics.stroke({ color: stroke.color, width: stroke.width, alpha: stroke.opacity });
  }
}

export function createLine(node: BaseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawLine(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.components.effects?.effects ?? [], node);

  return { displayObject: container, type: 'line', parentId: node.parentId, graphics };
}

export function updateLine(entry: DisplayObjectEntry, node: BaseNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawLine(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.components.effects?.effects ?? [], node);
}
