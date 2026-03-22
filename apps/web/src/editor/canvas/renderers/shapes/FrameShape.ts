import { Container, Graphics, Text } from 'pixi.js';
import type { FrameNode } from '../../../../types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

const LABEL_OFFSET_Y = -20;
const LABEL_FONT_SIZE = 12;

export function createFrame(node: FrameNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const label = new Text({
    text: node.name,
    style: {
      fontSize: LABEL_FONT_SIZE,
      fill: '#999999',
      fontFamily: 'Inter, sans-serif',
    },
  });
  label.y = LABEL_OFFSET_Y;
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
    mask.fill({ color: 0xffffff });
    childContainer.addChild(mask);
    childContainer.mask = mask;
  }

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

function drawFrameBackground(graphics: Graphics, node: FrameNode): void {
  graphics.clear();
  const fill = node.styles.fills.find((f) => f.visible);
  const stroke = node.styles.strokes.find((s) => s.visible);

  if (fill) {
    graphics.rect(0, 0, node.width, node.height);
    graphics.fill({ color: fill.color, alpha: fill.opacity });
  }

  if (stroke) {
    graphics.rect(0, 0, node.width, node.height);
    graphics.stroke({ color: stroke.color, width: stroke.width, alpha: stroke.opacity });
  }
}

export function updateFrame(entry: DisplayObjectEntry, node: FrameNode): void {
  entry.displayObject.position.set(node.x, node.y);
  entry.displayObject.rotation = (node.rotation * Math.PI) / 180;
  entry.displayObject.alpha = node.opacity;
  entry.displayObject.visible = node.visible;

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
      mask.fill({ color: 0xffffff });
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
      entry.mask.fill({ color: 0xffffff });
    }
  }
}
