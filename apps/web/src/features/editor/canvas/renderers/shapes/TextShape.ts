import { Container, Text, TextStyle } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { setupContainer, updateContainer } from './drawStyles';

function buildTextStyle(node: BaseNode): Partial<TextStyle> {
  const fills = node.components.fills?.fills ?? [];
  const fill = fills.find((f) => f.visible);
  const text = node.components.text!;
  const { width } = node.components.transform;
  const lineHeight =
    text.lineHeight === 'auto'
      ? text.fontSize * 1.2
      : text.lineHeight * text.fontSize;

  return {
    fontFamily: text.fontFamily,
    fontSize: text.fontSize,
    fontWeight: String(text.fontWeight) as TextStyle['fontWeight'],
    fill: fill?.color ?? '#000000',
    wordWrap: true,
    wordWrapWidth: width,
    lineHeight,
    align: text.textAlign as 'left' | 'center' | 'right',
  };
}

function applyVerticalAlign(textObj: Text, node: BaseNode): void {
  const va = node.components.text!.verticalAlign;
  const { height } = node.components.transform;
  if (va === 'top') textObj.y = 0;
  else if (va === 'center') textObj.y = (height - textObj.height) / 2;
  else if (va === 'bottom') textObj.y = height - textObj.height;
}

export function createText(node: BaseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const text = new Text({ text: node.components.text!.content, style: buildTextStyle(node) });
  applyVerticalAlign(text, node);
  container.addChild(text);
  applyEffects(container, node.components.effects?.effects ?? [], node);

  return { displayObject: container, type: 'text', parentId: node.parentId, text };
}

export function updateText(entry: DisplayObjectEntry, node: BaseNode): void {
  updateContainer(entry.displayObject, node);

  if (entry.text) {
    entry.text.text = node.components.text!.content;
    Object.assign(entry.text.style, buildTextStyle(node));
    applyVerticalAlign(entry.text, node);
  }
  applyEffects(entry.displayObject, node.components.effects?.effects ?? [], node);
}
