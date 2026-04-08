export interface TextMeasureStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing?: number;
  paragraphSpacing?: number;
}

export interface MeasuredLine {
  text: string;
  y: number;
  height: number;
  width: number;
  charOffsets: number[];
  startIndex: number;
}

export interface CursorSlot {
  x: number;
  y: number;
  height: number;
  line: number;
}

export interface MeasuredText {
  lines: MeasuredLine[];
  cursorSlots: CursorSlot[];
  totalHeight: number;
  maxWidth: number;
}

interface TextMetricsProvider {
  measureText(text: string): { width: number };
  setFont(font: string): void;
}

class CanvasTextMetrics implements TextMetricsProvider {
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

  constructor(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  measureText(text: string): { width: number } {
    return this.ctx.measureText(text);
  }

  setFont(font: string): void {
    this.ctx.font = font;
  }
}

class EstimatedTextMetrics implements TextMetricsProvider {
  private avgCharWidth = 8;

  measureText(text: string): { width: number } {
    return { width: text.length * this.avgCharWidth };
  }

  setFont(font: string): void {
    const match = font.match(/(\d+)px/);
    if (match) {
      this.avgCharWidth = parseInt(match[1]!, 10) * 0.6;
    }
  }
}

export class TextMeasurer {
  private metrics: TextMetricsProvider;

  constructor() {
    let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

    if (typeof OffscreenCanvas !== 'undefined') {
      ctx = new OffscreenCanvas(1, 1).getContext('2d');
    }
    if (!ctx && typeof document !== 'undefined') {
      ctx = document.createElement('canvas').getContext('2d');
    }

    this.metrics = ctx ? new CanvasTextMetrics(ctx) : new EstimatedTextMetrics();
  }

  measure(text: string, style: TextMeasureStyle, wrapWidth: number | null): MeasuredText {
    this.metrics.setFont(`${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`);
    const lineHeight = style.lineHeight;
    const ls = style.letterSpacing ?? 0;
    const ps = style.paragraphSpacing ?? 0;

    const rawLines = this.breakLines(text, wrapWidth);
    const lines: MeasuredLine[] = [];
    const cursorSlots: CursorSlot[] = [];
    let charIndex = 0;
    let maxWidth = 0;
    let yOffset = 0;

    for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
      const lineText = rawLines[lineIdx]!.text;
      const y = yOffset;
      const charOffsets = this.measureCharOffsets(lineText, ls);
      const lineWidth =
        lineText.length > 0
          ? charOffsets[charOffsets.length - 1]! +
            this.measureCharWidth(lineText, lineText.length - 1) +
            ls
          : 0;

      lines.push({
        text: lineText,
        y,
        height: lineHeight,
        width: lineWidth,
        charOffsets,
        startIndex: charIndex,
      });

      if (lineWidth > maxWidth) maxWidth = lineWidth;

      for (let i = 0; i <= lineText.length; i++) {
        const x = i < lineText.length ? charOffsets[i]! : lineWidth;
        cursorSlots.push({ x, y, height: lineHeight, line: lineIdx });
      }

      charIndex += lineText.length;
      yOffset += lineHeight;
      if (rawLines[lineIdx]!.endsWithNewline) {
        charIndex += 1;
        yOffset += ps;
      }
    }

    if (lines.length === 0) {
      lines.push({
        text: '',
        y: 0,
        height: lineHeight,
        width: 0,
        charOffsets: [],
        startIndex: 0,
      });
      cursorSlots.push({ x: 0, y: 0, height: lineHeight, line: 0 });
    }

    return {
      lines,
      cursorSlots,
      totalHeight: yOffset > 0 ? yOffset : lineHeight,
      maxWidth,
    };
  }

  hitTestPoint(metrics: MeasuredText, localX: number, localY: number, lineXOffset?: (lineWidth: number) => number): number {
    const { lines } = metrics;
    if (lines.length === 0) return 0;

    let lineIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (localY >= lines[i]!.y) lineIdx = i;
    }
    if (localY < 0) lineIdx = 0;

    const line = lines[lineIdx]!;
    if (line.text.length === 0) return line.startIndex;

    const xOff = lineXOffset ? lineXOffset(line.width) : 0;
    const adjustedX = localX - xOff;

    if (adjustedX <= 0) return line.startIndex;

    for (let i = 0; i < line.text.length; i++) {
      const charX = line.charOffsets[i]!;
      const charW = this.measureCharWidth(line.text, i);
      if (adjustedX < charX + charW / 2) {
        return line.startIndex + i;
      }
    }

    return line.startIndex + line.text.length;
  }

  findWordBoundary(text: string, pos: number): [number, number] {
    const wordChars = /[\w]/;
    let start = pos;
    let end = pos;

    while (start > 0 && wordChars.test(text[start - 1]!)) start--;
    while (end < text.length && wordChars.test(text[end]!)) end++;

    if (start === end && pos < text.length) {
      end = pos + 1;
    }

    return [start, end];
  }

  findLineBoundary(metrics: MeasuredText, cursorPos: number): [number, number] {
    for (const line of metrics.lines) {
      const lineEnd = line.startIndex + line.text.length;
      if (cursorPos >= line.startIndex && cursorPos <= lineEnd) {
        return [line.startIndex, lineEnd];
      }
    }
    const last = metrics.lines[metrics.lines.length - 1]!;
    return [last.startIndex, last.startIndex + last.text.length];
  }

  getLineForCursor(metrics: MeasuredText, cursorPos: number): number {
    for (let i = 0; i < metrics.lines.length; i++) {
      const line = metrics.lines[i]!;
      const lineEnd = line.startIndex + line.text.length;
      if (cursorPos >= line.startIndex && cursorPos <= lineEnd) return i;
    }
    return metrics.lines.length - 1;
  }

  getCursorXInLine(metrics: MeasuredText, lineIdx: number, cursorPos: number): number {
    const line = metrics.lines[lineIdx]!;
    const posInLine = cursorPos - line.startIndex;
    if (posInLine <= 0) return 0;
    if (posInLine >= line.text.length) return line.width;
    return line.charOffsets[posInLine]!;
  }

  findCursorAtX(metrics: MeasuredText, lineIdx: number, targetX: number): number {
    const line = metrics.lines[lineIdx];
    if (!line || line.text.length === 0) return line?.startIndex ?? 0;

    for (let i = 0; i < line.text.length; i++) {
      const charX = line.charOffsets[i]!;
      const charW = this.measureCharWidthFromLine(line, i);
      if (targetX < charX + charW / 2) {
        return line.startIndex + i;
      }
    }
    return line.startIndex + line.text.length;
  }

  private measureCharWidthFromLine(line: MeasuredLine, i: number): number {
    if (i < line.text.length - 1) {
      return line.charOffsets[i + 1]! - line.charOffsets[i]!;
    }
    return line.width - line.charOffsets[i]!;
  }

  private breakLines(text: string, wrapWidth: number | null): { text: string; endsWithNewline: boolean }[] {
    if (text === '') return [{ text: '', endsWithNewline: false }];

    const paragraphs = text.split('\n');

    if (wrapWidth === null) {
      return paragraphs.map((p, i) => ({ text: p, endsWithNewline: i < paragraphs.length - 1 }));
    }

    const result: { text: string; endsWithNewline: boolean }[] = [];
    for (let pi = 0; pi < paragraphs.length; pi++) {
      const para = paragraphs[pi]!;
      const isLastParagraph = pi === paragraphs.length - 1;
      if (para === '') {
        result.push({ text: '', endsWithNewline: !isLastParagraph });
        continue;
      }
      const wrapped = this.wrapLine(para, wrapWidth);
      for (let wi = 0; wi < wrapped.length; wi++) {
        const isLastWrapLine = wi === wrapped.length - 1;
        result.push({ text: wrapped[wi]!, endsWithNewline: isLastWrapLine && !isLastParagraph });
      }
    }
    return result;
  }

  private wrapLine(text: string, maxWidth: number): string[] {
    const words = text.split(/(\s+)/);
    const lines: string[] = [];
    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine + word;
      const testWidth = this.metrics.measureText(testLine).width;

      if (testWidth > maxWidth && currentLine !== '') {
        lines.push(currentLine);
        currentLine = word.trimStart();
      } else {
        currentLine = testLine;
      }

      // Break words that exceed maxWidth on their own (binary search)
      while (this.metrics.measureText(currentLine).width > maxWidth && currentLine.length > 1) {
        let lo = 1, hi = currentLine.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (this.metrics.measureText(currentLine.substring(0, mid)).width <= maxWidth) {
            lo = mid;
          } else {
            hi = mid - 1;
          }
        }
        lines.push(currentLine.substring(0, lo));
        currentLine = currentLine.substring(lo);
      }
    }

    if (currentLine !== '') lines.push(currentLine);
    if (lines.length === 0) lines.push('');

    return lines;
  }

  private measureCharOffsets(text: string, letterSpacing = 0): number[] {
    const offsets: number[] = [];
    for (let i = 0; i < text.length; i++) {
      const sub = text.substring(0, i);
      offsets.push(this.metrics.measureText(sub).width + letterSpacing * i);
    }
    return offsets;
  }

  private measureCharWidth(text: string, index: number): number {
    if (index >= text.length) return 0;
    return this.metrics.measureText(text[index]!).width;
  }
}
