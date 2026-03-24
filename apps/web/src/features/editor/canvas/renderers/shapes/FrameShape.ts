import { Container, Graphics, Text } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawRectFillsAndStrokes, setupContainer, updateContainer } from './drawStyles';
import { FRAME_LABEL_OFFSET_Y, FRAME_LABEL_FONT_SIZE, FRAME_LABEL_COLOR, MASK_FILL_COLOR } from '@/constants/canvas';

export function createFrame(node: BaseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const label = new Text({
    text: node.name,
    style: {
      fontSize: FRAME_LABEL_FONT_SIZE,
      fill: FRAME_LABEL_COLOR,
      fontFamily: 'Inter, sans-serif',
    },
  });
  label.y = FRAME_LABEL_OFFSET_Y;
  container.addChild(label);

  const background = new Graphics();
  drawRectFillsAndStrokes(background, node);
  container.addChild(background);

  const childContainer = new Container();
  container.addChild(childContainer);

  const { width, height } = node.components.transform;
  let mask: Graphics | undefined;
  if (node.components.children?.clipContent) {
    mask = new Graphics();
    mask.rect(0, 0, width, height);
    mask.fill({ color: MASK_FILL_COLOR });
    childContainer.addChild(mask);
    childContainer.mask = mask;
  }

  applyEffects(container, node.components.effects?.effects ?? [], node);

  return {
    displayObject: container,
    type: 'frame',
    parentId: node.parentId,
    label,
    background,
    childContainer,
    mask,
  };
}

export function updateFrame(entry: DisplayObjectEntry, node: BaseNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.label) {
    entry.label.text = node.name;
  }

  if (entry.background) {
    drawRectFillsAndStrokes(entry.background, node);
  }

  const { width, height } = node.components.transform;
  const clipContent = node.components.children?.clipContent ?? false;

  if (entry.childContainer) {
    if (clipContent && !entry.mask) {
      const mask = new Graphics();
      mask.rect(0, 0, width, height);
      mask.fill({ color: MASK_FILL_COLOR });
      entry.childContainer.addChild(mask);
      entry.childContainer.mask = mask;
      entry.mask = mask;
    } else if (!clipContent && entry.mask) {
      entry.childContainer.mask = null;
      entry.mask.destroy();
      entry.mask = undefined;
    } else if (entry.mask) {
      entry.mask.clear();
      entry.mask.rect(0, 0, width, height);
      entry.mask.fill({ color: MASK_FILL_COLOR });
    }
  }
  applyEffects(entry.displayObject, node.components.effects?.effects ?? [], node);
}
