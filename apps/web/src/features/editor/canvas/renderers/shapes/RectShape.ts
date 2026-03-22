import { Container, Graphics } from 'pixi.js';
import type { RectNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawFills, drawStrokes, drawRoundedRect, insetRadii, setupContainer, updateContainer } from './drawStyles';

function drawRect(graphics: Graphics, node: RectNode): void {
  graphics.clear();
  const cr = node.styles.cornerRadius;

  drawFills(graphics, node.styles.fills, (g) => {
    drawRoundedRect(g, 0, 0, node.width, node.height, cr);
  });

  drawStrokes(graphics, node.styles.strokes, (g, inset) => {
    drawRoundedRect(g, inset, inset, node.width - inset * 2, node.height - inset * 2, insetRadii(cr, inset));
  });
}

export function createRect(node: RectNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawRect(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.styles.effects, node);

  return { displayObject: container, type: 'rect', parentId: node.parentId, graphics };
}

export function updateRect(entry: DisplayObjectEntry, node: RectNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.graphics) {
    drawRect(entry.graphics, node);
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
