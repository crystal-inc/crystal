import { Graphics, Text, TextStyle } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { rgbaToCss } from '@repo/paint';
import type { EngineContext } from '../core/EnginePlugin';
import type { MeasuredText } from './TextMeasurer';
import { TextMeasurer } from './TextMeasurer';
import { BaseShape } from './BaseShape';
import { computeTextOffsets } from './textAlign';

export function applyTextTransform(
  content: string,
  transform: 'none' | 'uppercase' | 'lowercase' | 'capitalize',
): string {
  switch (transform) {
    case 'uppercase':
      return content.toUpperCase();
    case 'lowercase':
      return content.toLowerCase();
    case 'capitalize':
      return content.replace(/\b\w/g, (ch) => ch.toUpperCase());
    default:
      return content;
  }
}

function buildTextStyle(node: BaseNode): Partial<TextStyle> {
  const fills = node.components.fills?.fills ?? [];
  const fill = fills.find((f) => f.visible);
  const text = node.components.text!;
  const { width } = node.components.transform;
  const autoResize = text.autoResize ?? 'width';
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
    wordWrap: autoResize !== 'width',
    wordWrapWidth: width,
    breakWords: true,
    lineHeight,
    letterSpacing: text.letterSpacing ?? 0,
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

const SELECTION_ALPHA = 0.3;
const CURSOR_WIDTH = 1;

export class TextShape extends BaseShape {
  private textDisplay: Text;
  private cursorGraphics: Graphics;
  private selectionGraphics: Graphics;
  private decorationGraphics: Graphics;
  private measurer = new TextMeasurer();
  private lastStyleKey = '';

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);

    this.selectionGraphics = new Graphics();
    const text = node.components.text!;
    this.textDisplay = new Text({
      text: applyTextTransform(text.content, text.textTransform ?? 'none'),
      style: buildTextStyle(node),
    });
    this.cursorGraphics = new Graphics();
    this.decorationGraphics = new Graphics();

    // Z-order: selection → text → decoration → cursor
    this.container.addChild(this.selectionGraphics);
    applyVerticalAlign(this.textDisplay, node);
    this.container.addChild(this.textDisplay);
    this.container.addChild(this.decorationGraphics);
    this.container.addChild(this.cursorGraphics);
  }

  protected onUpdate(): void {
    const text = this.node.components.text!;
    const content = text.content;
    const t = this.node.components.transform;
    const styleKey = `${content}|${text.fontSize}|${text.fontFamily}|${text.fontWeight}|${text.lineHeight}|${text.textAlign}|${text.verticalAlign}|${text.autoResize}|${t.width}|${t.height}|${text.letterSpacing ?? 0}|${text.textDecoration ?? 'none'}|${text.textTransform ?? 'none'}`;

    if (styleKey !== this.lastStyleKey) {
      const style = buildTextStyle(this.node);
      this.textDisplay.text = applyTextTransform(content, text.textTransform ?? 'none');
      Object.assign(this.textDisplay.style, style);
      applyVerticalAlign(this.textDisplay, this.node);
      this.lastStyleKey = styleKey;
    }

    this.drawDecoration();
    this.updateEditingOverlay();
  }

  private drawDecoration(): void {
    this.decorationGraphics.clear();

    const text = this.node.components.text!;
    const decoration = text.textDecoration ?? 'none';
    if (decoration === 'none') return;

    const fills = this.node.components.fills?.fills ?? [];
    const fill = fills.find((f) => f.visible);
    const color = fill
      ? fill.paint.type === 'solid'
        ? rgbaToCss(fill.paint.color)
        : rgbaToCss(fill.paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 1 })
      : '#000000';

    const t = this.node.components.transform;
    const lineHeight =
      text.lineHeight === 'auto'
        ? text.fontSize * 1.2
        : text.lineHeight * text.fontSize;

    // Try to use editing metrics if available, otherwise measure ourselves
    const editingMetrics = this.context.textEditing?.getMetrics();
    const metrics = editingMetrics ?? this.measurer.measure(
      applyTextTransform(text.content, text.textTransform ?? 'none'),
      {
        fontFamily: text.fontFamily,
        fontSize: text.fontSize,
        fontWeight: text.fontWeight,
        lineHeight,
        letterSpacing: text.letterSpacing ?? 0,
        paragraphSpacing: text.paragraphSpacing ?? 0,
      },
      (text.autoResize ?? 'width') === 'width' ? null : t.width,
    );

    const { vaOffset, getLineXOffset } = computeTextOffsets(
      t.width, t.height, metrics.totalHeight, text.textAlign, text.verticalAlign,
    );

    const thickness = Math.max(1, text.fontSize / 14);

    for (const line of metrics.lines) {
      if (line.text.length === 0) continue;
      const xOff = getLineXOffset(line.width);
      let yPos: number;
      if (decoration === 'underline') {
        yPos = line.y + vaOffset + line.height - 2;
      } else {
        // strikethrough
        yPos = line.y + vaOffset + line.height / 2;
      }
      this.decorationGraphics.rect(xOff, yPos, line.width, thickness);
      this.decorationGraphics.fill({ color });
    }
  }

  private updateEditingOverlay(): void {
    this.cursorGraphics.clear();
    this.selectionGraphics.clear();

    const editingState = this.context.state.getEditingState();
    if (editingState.nodeId !== this.node.id) return;

    const textEditing = this.context.textEditing;
    if (!textEditing) return;

    const metrics = textEditing.getMetrics();
    if (!metrics) return;

    const fills = this.node.components.fills?.fills ?? [];
    const fill = fills.find((f) => f.visible);
    const cursorColor = fill
      ? fill.paint.type === 'solid'
        ? rgbaToCss(fill.paint.color)
        : rgbaToCss(fill.paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 1 })
      : '#000000';
    const theme = this.context.state.getTheme();

    const text = this.node.components.text!;
    const t = this.node.components.transform;
    const { vaOffset, getLineXOffset } = computeTextOffsets(
      t.width, t.height, metrics.totalHeight, text.textAlign, text.verticalAlign,
    );

    // Draw selection highlights
    if (editingState.selectionStart !== null && editingState.selectionEnd !== null) {
      const selColor = theme.selectionColor;

      for (const line of metrics.lines) {
        const lineEnd = line.startIndex + line.text.length;
        const selStart = editingState.selectionStart;
        const selEnd = editingState.selectionEnd;

        if (selEnd <= line.startIndex || selStart >= lineEnd) continue;

        const startInLine = Math.max(0, selStart - line.startIndex);
        const endInLine = Math.min(line.text.length, selEnd - line.startIndex);

        const x1 =
          startInLine < line.charOffsets.length ? line.charOffsets[startInLine]! : line.width;
        const x2 =
          endInLine < line.charOffsets.length ? line.charOffsets[endInLine]! : line.width;
        const xOff = getLineXOffset(line.width);

        this.selectionGraphics.rect(x1 + xOff, line.y + vaOffset, x2 - x1, line.height);
        this.selectionGraphics.fill({ color: selColor, alpha: SELECTION_ALPHA });
      }
    }

    // Draw blinking cursor
    if (editingState.cursorVisible) {
      const lineIdx = this.findCursorLine(metrics, editingState.cursorPos);
      const line = metrics.lines[lineIdx]!;
      const posInLine = editingState.cursorPos - line.startIndex;
      const cursorX =
        posInLine < line.charOffsets.length ? line.charOffsets[posInLine]! : line.width;

      const cxOff = getLineXOffset(line.width);
      this.cursorGraphics.rect(cursorX + cxOff, line.y + vaOffset, CURSOR_WIDTH, line.height);
      this.cursorGraphics.fill({ color: cursorColor });
    }
  }

  private findCursorLine(metrics: MeasuredText, cursorPos: number): number {
    for (let i = 0; i < metrics.lines.length; i++) {
      const line = metrics.lines[i]!;
      const lineEnd = line.startIndex + line.text.length;
      if (cursorPos >= line.startIndex && cursorPos <= lineEnd) return i;
    }
    return Math.max(0, metrics.lines.length - 1);
  }

  // Text shapes don't draw fills/strokes via graphics; text color comes from text style
  protected drawShape(_g: Graphics, _inset?: number): void {}
}
