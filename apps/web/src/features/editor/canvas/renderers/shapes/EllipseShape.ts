import { Container, Graphics } from 'pixi.js';
import type { EllipseNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawFills, drawStrokes, setupContainer, updateContainer } from './drawStyles';

function drawEllipse(graphics: Graphics, node: EllipseNode): void {
  graphics.clear();
  const rx = node.width / 2;
  const ry = node.height / 2;

  drawFills(graphics, node.styles.fills, (g) => {
    g.ellipse(rx, ry, rx, ry);
  });

  drawStrokes(graphics, node.styles.strokes, (g, inset) => {
    g.ellipse(rx, ry, rx - inset, ry - inset);
  });
}

export function createEllipse(node: EllipseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawEllipse(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.styles.effects, node);

  return { displayObject: container, type: 'ellipse', parentId: node.parentId, graphics };
}

export function updateEllipse(entry: DisplayObjectEntry, node: EllipseNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawEllipse(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
