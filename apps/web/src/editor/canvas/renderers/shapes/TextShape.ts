import { Container, Text, TextStyle } from 'pixi.js';
import type { TextNode } from '../../../../types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

function buildTextStyle(node: TextNode): Partial<TextStyle> {
  const fill = node.styles.fills.find((f) => f.visible);
  const lineHeight =
    node.properties.lineHeight === 'auto'
      ? node.properties.fontSize * 1.2
      : node.properties.lineHeight * node.properties.fontSize;

  return {
    fontFamily: node.properties.fontFamily,
    fontSize: node.properties.fontSize,
    fontWeight: String(node.properties.fontWeight) as TextStyle['fontWeight'],
    fill: fill?.color ?? '#000000',
    wordWrap: true,
    wordWrapWidth: node.width,
    lineHeight,
    align: node.properties.textAlign as 'left' | 'center' | 'right',
  };
}

function applyVerticalAlign(text: Text, node: TextNode): void {
  const va = node.properties.verticalAlign;
  if (va === 'top') {
    text.y = 0;
  } else if (va === 'center') {
    text.y = (node.height - text.height) / 2;
  } else if (va === 'bottom') {
    text.y = node.height - text.height;
  }
}

export function createText(node: TextNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const text = new Text({ text: node.properties.content, style: buildTextStyle(node) });
  applyVerticalAlign(text, node);
  container.addChild(text);

  return { displayObject: container, type: 'text', parentId: node.parentId, text };
}

export function updateText(entry: DisplayObjectEntry, node: TextNode): void {
  entry.displayObject.position.set(node.x, node.y);
  entry.displayObject.rotation = (node.rotation * Math.PI) / 180;
  entry.displayObject.alpha = node.opacity;
  entry.displayObject.visible = node.visible;

  if (entry.text) {
    entry.text.text = node.properties.content;
    Object.assign(entry.text.style, buildTextStyle(node));
    applyVerticalAlign(entry.text, node);
  }
}
