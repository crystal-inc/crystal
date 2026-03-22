import { Container, Graphics, Text } from 'pixi.js';
import type { FrameNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawFills, drawStrokes, drawRoundedRect, insetRadii, setupContainer, updateContainer } from './drawStyles';
import { FRAME_LABEL_OFFSET_Y, FRAME_LABEL_FONT_SIZE, FRAME_LABEL_COLOR, MASK_FILL_COLOR } from '@/constants/canvas';

function drawFrameBackground(graphics: Graphics, node: FrameNode): void {
  graphics.clear();
  const cr = node.styles.cornerRadius;

  drawFills(graphics, node.styles.fills, (g) => {
    drawRoundedRect(g, 0, 0, node.width, node.height, cr);
  });

  drawStrokes(graphics, node.styles.strokes, (g, inset) => {
    drawRoundedRect(g, inset, inset, node.width - inset * 2, node.height - inset * 2, insetRadii(cr, inset));
  });
}

export function createFrame(node: FrameNode): DisplayObjectEntry {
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
  drawFrameBackground(background, node);
  container.addChild(background);

  const childContainer = new Container();
  container.addChild(childContainer);

  let mask: Graphics | undefined;
  if (node.properties.clipContent) {
    mask = new Graphics();
    mask.rect(0, 0, node.width, node.height);
    mask.fill({ color: MASK_FILL_COLOR });
    childContainer.addChild(mask);
    childContainer.mask = mask;
  }

  applyEffects(container, node.styles.effects, node);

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

export function updateFrame(entry: DisplayObjectEntry, node: FrameNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.label) {
    entry.label.text = node.name;
  }

  if (entry.background) {
    drawFrameBackground(entry.background, node);
  }

  if (entry.childContainer) {
    if (node.properties.clipContent && !entry.mask) {
      const mask = new Graphics();
      mask.rect(0, 0, node.width, node.height);
      mask.fill({ color: MASK_FILL_COLOR });
      entry.childContainer.addChild(mask);
      entry.childContainer.mask = mask;
      entry.mask = mask;
    } else if (!node.properties.clipContent && entry.mask) {
      entry.childContainer.mask = null;
      entry.mask.destroy();
      entry.mask = undefined;
    } else if (entry.mask) {
      entry.mask.clear();
      entry.mask.rect(0, 0, node.width, node.height);
      entry.mask.fill({ color: MASK_FILL_COLOR });
    }
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
