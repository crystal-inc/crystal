import { Container, Graphics } from 'pixi.js';
import type { RectNode } from '../../../../types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

function getFirstVisibleFill(node: RectNode): { color: string; opacity: number } | null {
  const fill = node.styles.fills.find((f) => f.visible);
  return fill ? { color: fill.color, opacity: fill.opacity } : null;
}

function getFirstVisibleStroke(node: RectNode): { color: string; width: number; opacity: number } | null {
  const stroke = node.styles.strokes.find((s) => s.visible);
  return stroke ? { color: stroke.color, width: stroke.width, opacity: stroke.opacity } : null;
}

function drawRect(graphics: Graphics, node: RectNode): void {
  graphics.clear();

  const fill = getFirstVisibleFill(node);
  const stroke = getFirstVisibleStroke(node);
  const cr = node.styles.cornerRadius;
  const radius = Array.isArray(cr) ? cr[0] : cr;

  if (fill) {
    graphics.roundRect(0, 0, node.width, node.height, radius);
    graphics.fill({ color: fill.color, alpha: fill.opacity });
  }

  if (stroke) {
    graphics.roundRect(0, 0, node.width, node.height, radius);
    graphics.stroke({ color: stroke.color, width: stroke.width, alpha: stroke.opacity });
  }
}

export function createRect(node: RectNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const graphics = new Graphics();
  drawRect(graphics, node);
  container.addChild(graphics);

  return { displayObject: container, type: 'rect', parentId: node.parentId, graphics };
}

export function updateRect(entry: DisplayObjectEntry, node: RectNode): void {
  const { displayObject, graphics } = entry;
  displayObject.position.set(node.x, node.y);
  displayObject.rotation = (node.rotation * Math.PI) / 180;
  displayObject.alpha = node.opacity;
  displayObject.visible = node.visible;

  if (graphics) {
    drawRect(graphics, node);
  }
}
