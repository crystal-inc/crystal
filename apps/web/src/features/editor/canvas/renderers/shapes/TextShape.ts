import { Container, Text, TextStyle } from 'pixi.js';
import type { TextNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { setupContainer, updateContainer } from './drawStyles';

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
  if (va === 'top') text.y = 0;
  else if (va === 'center') text.y = (node.height - text.height) / 2;
  else if (va === 'bottom') text.y = node.height - text.height;
}

export function createText(node: TextNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const text = new Text({ text: node.properties.content, style: buildTextStyle(node) });
  applyVerticalAlign(text, node);
  container.addChild(text);
  applyEffects(container, node.styles.effects, node);

  return { displayObject: container, type: 'text', parentId: node.parentId, text };
}

export function updateText(entry: DisplayObjectEntry, node: TextNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.text) {
    entry.text.text = node.properties.content;
    Object.assign(entry.text.style, buildTextStyle(node));
    applyVerticalAlign(entry.text, node);
  }
  applyEffects(entry.displayObject, node.styles.effects, node);
}
