import { Container, Graphics } from 'pixi.js';
import type { EllipseNode } from '../../../../types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

function drawEllipse(graphics: Graphics, node: EllipseNode): void {
  graphics.clear();

  const fill = node.styles.fills.find((f) => f.visible);
  const stroke = node.styles.strokes.find((s) => s.visible);
  const rx = node.width / 2;
  const ry = node.height / 2;

  if (fill) {
    graphics.ellipse(rx, ry, rx, ry);
    graphics.fill({ color: fill.color, alpha: fill.opacity });
  }

  if (stroke) {
    graphics.ellipse(rx, ry, rx, ry);
    graphics.stroke({ color: stroke.color, width: stroke.width, alpha: stroke.opacity });
  }
}

export function createEllipse(node: EllipseNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const graphics = new Graphics();
  drawEllipse(graphics, node);
  container.addChild(graphics);

  return { displayObject: container, type: 'ellipse', parentId: node.parentId, graphics };
}

export function updateEllipse(entry: DisplayObjectEntry, node: EllipseNode): void {
  entry.displayObject.position.set(node.x, node.y);
  entry.displayObject.rotation = (node.rotation * Math.PI) / 180;
  entry.displayObject.alpha = node.opacity;
  entry.displayObject.visible = node.visible;

  if (entry.graphics) {
    drawEllipse(entry.graphics, node);
  }
}
