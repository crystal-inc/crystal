import { Container, Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawRectFillsAndStrokes, setupContainer, updateContainer } from './drawStyles';

export function createRect(node: BaseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawRectFillsAndStrokes(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.components.effects?.effects ?? [], node);

  return { displayObject: container, type: 'rect', parentId: node.parentId, graphics };
}

export function updateRect(entry: DisplayObjectEntry, node: BaseNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawRectFillsAndStrokes(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.components.effects?.effects ?? [], node);
}
