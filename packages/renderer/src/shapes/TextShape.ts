import { Graphics, Text, TextStyle } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { rgbaToCss } from '@repo/engine';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';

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
    fill: fill
      ? fill.paint.type === 'solid'
        ? rgbaToCss(fill.paint.color)
        : rgbaToCss(fill.paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 1 })
      : '#000000',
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

export class TextShape extends BaseShape {
  private textDisplay: Text;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);

    this.textDisplay = new Text({
      text: node.components.text!.content,
      style: buildTextStyle(node),
    });
    applyVerticalAlign(this.textDisplay, node);
    this.container.addChild(this.textDisplay);
  }

  protected onUpdate(): void {
    this.textDisplay.text = this.node.components.text!.content;
    Object.assign(this.textDisplay.style, buildTextStyle(this.node));
    applyVerticalAlign(this.textDisplay, this.node);
  }

  // Text shapes don't draw fills/strokes via graphics; text color comes from text style
  protected drawShape(_g: Graphics, _inset?: number): void {}
}
