import { Container, Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawFills, drawStrokes, setupContainer, updateContainer } from './drawStyles';

function drawEllipse(graphics: Graphics, node: BaseNode): void {
  graphics.clear();
  const { width, height } = node.components.transform;
  const rx = width / 2;
  const ry = height / 2;
  const fills = node.components.fills?.fills ?? [];
  const strokes = node.components.strokes?.strokes ?? [];

  drawFills(graphics, fills, (g) => {
    g.ellipse(rx, ry, rx, ry);
  });

  drawStrokes(graphics, strokes, (g, inset) => {
    g.ellipse(rx, ry, rx - inset, ry - inset);
  });
}

export function createEllipse(node: BaseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawEllipse(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.components.effects?.effects ?? [], node);

  return { displayObject: container, type: 'ellipse', parentId: node.parentId, graphics };
}

export function updateEllipse(entry: DisplayObjectEntry, node: BaseNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawEllipse(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.components.effects?.effects ?? [], node);
}
