import { Container, Graphics } from 'pixi.js';
import type { RectNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawRectFillsAndStrokes, setupContainer, updateContainer } from './drawStyles';

export function createRect(node: RectNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawRectFillsAndStrokes(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.styles.effects, node);

  return { displayObject: container, type: 'rect', parentId: node.parentId, graphics };
}

export function updateRect(entry: DisplayObjectEntry, node: RectNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawRectFillsAndStrokes(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
