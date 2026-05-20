import type { LayoutRun } from './types';
import { applyTextCase, getMeasureContext, measureRunWidth } from './measure';

/**
 * Description of a single un-wrapped paragraph run as it leaves the walker.
 * The runs are pre-measured at their full text length; the wrap pass slices
 * them into per-line LayoutRun arrays respecting `availableWidth`.
 */
export interface UnwrappedRun {
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  color: string;
  letterSpacing: number;
  textDecoration: LayoutRun['textDecoration'];
  textCase: LayoutRun['textCase'];
  lineHeightPx: number;
  textDecorationStyle: LayoutRun['textDecorationStyle'];
  textDecorationOffset: LayoutRun['textDecorationOffset'];
  textDecorationThickness: LayoutRun['textDecorationThickness'];
  textDecorationColor: LayoutRun['textDecorationColor'];
  textDecorationSkipInk: LayoutRun['textDecorationSkipInk'];
  hyperlink: LayoutRun['hyperlink'];
}

export interface WrappedLine {
  runs: LayoutRun[];
}

interface Token {
  text: string;
  isWhitespace: boolean;
}

function tokenize(text: string): Token[] {
  if (text.length === 0) return [];
  const tokens: Token[] = [];
  const re = /\s+|\S+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    tokens.push({ text: match[0], isWhitespace: /^\s+$/.test(match[0]) });
  }
  return tokens;
}

interface PendingGlyph {
  text: string;
  fromRun: number;
}

/**
 * Wrap a paragraph's runs onto lines respecting `availableWidth`. Long words
 * that wouldn't fit on a line of their own get char-broken at the last fitting
 * character (CSS `overflow-wrap: anywhere`, no hyphen).
 *
 * Pass `Infinity` for `availableWidth` to disable wrapping entirely.
 */
export function wrapRunsIntoLines(
  runs: UnwrappedRun[],
  availableWidth: number,
): WrappedLine[] {
  if (runs.length === 0) {
    return [{ runs: [] }];
  }

  const ctx = getMeasureContext();
  const lines: WrappedLine[] = [];
  let lineGlyphs: PendingGlyph[] = [];
  let lineWidth = 0;

  const flushLine = (): void => {
    lines.push({ runs: buildRunsFromGlyphs(lineGlyphs, runs) });
    lineGlyphs = [];
    lineWidth = 0;
  };

  const widthOf = (text: string, run: UnwrappedRun): number => {
    setFont(ctx, run);
    return measureRunWidth(ctx, applyTextCase(text, run.textCase), run.letterSpacing);
  };

  for (let runIdx = 0; runIdx < runs.length; runIdx++) {
    const run = runs[runIdx]!;
    const transformedText = applyTextCase(run.text, run.textCase);
    const tokens = tokenize(transformedText);

    for (const token of tokens) {
      const tokenWidth = widthOf(token.text, run);

      if (lineWidth + tokenWidth <= availableWidth) {
        appendToken(lineGlyphs, token.text, runIdx);
        lineWidth += tokenWidth;
        continue;
      }

      if (token.isWhitespace) {
        flushLine();
        continue;
      }

      if (lineGlyphs.length === 0) {
        const { fitted, remainder } = charBreak(ctx, token.text, run, availableWidth);
        if (fitted.length > 0) {
          appendToken(lineGlyphs, fitted, runIdx);
          lineWidth += widthOf(fitted, run);
          flushLine();
        }
        let rest = remainder;
        while (rest.length > 0) {
          const next = charBreak(ctx, rest, run, availableWidth);
          if (next.fitted.length === 0) {
            appendToken(lineGlyphs, rest[0]!, runIdx);
            lineWidth += widthOf(rest[0]!, run);
            rest = rest.slice(1);
          } else {
            appendToken(lineGlyphs, next.fitted, runIdx);
            lineWidth += widthOf(next.fitted, run);
            rest = next.remainder;
          }
          if (rest.length > 0) flushLine();
        }
        continue;
      }

      flushLine();
      if (tokenWidth <= availableWidth) {
        appendToken(lineGlyphs, token.text, runIdx);
        lineWidth += tokenWidth;
      } else {
        let rest = token.text;
        while (rest.length > 0) {
          const next = charBreak(ctx, rest, run, availableWidth);
          if (next.fitted.length === 0) {
            appendToken(lineGlyphs, rest[0]!, runIdx);
            lineWidth += widthOf(rest[0]!, run);
            rest = rest.slice(1);
          } else {
            appendToken(lineGlyphs, next.fitted, runIdx);
            lineWidth += widthOf(next.fitted, run);
            rest = next.remainder;
          }
          if (rest.length > 0) flushLine();
        }
      }
    }
  }

  flushLine();
  return lines;
}

function appendToken(buffer: PendingGlyph[], text: string, fromRun: number): void {
  for (const ch of text) buffer.push({ text: ch, fromRun });
}

function buildRunsFromGlyphs(glyphs: PendingGlyph[], sourceRuns: UnwrappedRun[]): LayoutRun[] {
  if (glyphs.length === 0) return [];
  const ctx = getMeasureContext();
  const out: LayoutRun[] = [];
  let i = 0;
  while (i < glyphs.length) {
    const start = i;
    const runIdx = glyphs[start]!.fromRun;
    while (i < glyphs.length && glyphs[i]!.fromRun === runIdx) i++;
    const text = glyphs.slice(start, i).map((g) => g.text).join('');
    const source = sourceRuns[runIdx]!;
    setFont(ctx, source);
    out.push({
      text,
      fontSize: source.fontSize,
      fontFamily: source.fontFamily,
      fontWeight: source.fontWeight,
      color: source.color,
      letterSpacing: source.letterSpacing,
      textDecoration: source.textDecoration,
      textCase: source.textCase,
      width: measureRunWidth(ctx, text, source.letterSpacing),
      height: source.lineHeightPx,
      textDecorationStyle: source.textDecorationStyle,
      textDecorationOffset: source.textDecorationOffset,
      textDecorationThickness: source.textDecorationThickness,
      textDecorationColor: source.textDecorationColor,
      textDecorationSkipInk: source.textDecorationSkipInk,
      hyperlink: source.hyperlink,
    });
  }
  return out;
}

function setFont(
  ctx: { font: string },
  run: { fontWeight: number; fontSize: number; fontFamily: string },
): void {
  ctx.font = `${run.fontWeight} ${run.fontSize}px ${run.fontFamily}`;
}

function charBreak(
  ctx: ReturnType<typeof getMeasureContext>,
  text: string,
  run: UnwrappedRun,
  availableWidth: number,
): { fitted: string; remainder: string } {
  if (text.length === 0) return { fitted: '', remainder: '' };
  setFont(ctx, run);
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    const w = measureRunWidth(ctx, text.slice(0, mid), run.letterSpacing);
    if (w <= availableWidth) lo = mid;
    else hi = mid - 1;
  }
  return { fitted: text.slice(0, lo), remainder: text.slice(lo) };
}
