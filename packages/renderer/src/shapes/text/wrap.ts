import type { LayoutRun } from './types';
import { applyTextCase, getMeasureContext, measureRunWidth } from './measure';
import { buildCanvasFontString } from './fontString';
import { graphemeBoundaries } from './graphemeBoundaries';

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
  fontStyle: LayoutRun['fontStyle'];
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
  /** PM document position of this run's first character (inclusive). */
  pmStart: number;
  /** PM document position just past this run's last character (exclusive). */
  pmEnd: number;
}

export interface WrappedLine {
  runs: LayoutRun[];
}

interface Token {
  text: string;
  isWhitespace: boolean;
  /** Character index in the source run's transformed text where this token starts. */
  startIndex: number;
}

function tokenize(text: string): Token[] {
  if (text.length === 0) return [];
  const tokens: Token[] = [];
  const re = /\s+|\S+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    tokens.push({
      text: match[0],
      isWhitespace: /^\s+$/.test(match[0]),
      startIndex: match.index,
    });
  }
  return tokens;
}

interface PendingGlyph {
  text: string;
  fromRun: number;
  /** Character index of this glyph within its source run's `text` (0-based). */
  charIndex: number;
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
    // TODO(text/wrap): textCase transforms that change glyph count (e.g.
    // 'ß' → 'SS' under 'upper'/'small-caps') desync charIndex from source-text
    // positions, so pmStart + charIndex on the resulting LayoutRun overshoots
    // the source PM range. Width measurement throughout the layout pipeline
    // also operates on transformed text — a proper fix needs to plumb
    // source ↔ transformed index maps. Tracked by the pinning test in
    // `__tests__/shapes/text/layout.test.ts` ("textCase upper grows ß → SS —
    // known issue, pmEnd overshoots").
    const transformedText = applyTextCase(run.text, run.textCase);
    const tokens = tokenize(transformedText);

    for (const token of tokens) {
      const tokenWidth = widthOf(token.text, run);

      if (lineWidth + tokenWidth <= availableWidth) {
        appendToken(lineGlyphs, token.text, runIdx, token.startIndex);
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
          appendToken(lineGlyphs, fitted, runIdx, token.startIndex);
          lineWidth += widthOf(fitted, run);
          flushLine();
        }
        let rest = remainder;
        // `fitted` is a prefix-slice of the same string as `token.text` (both
        // are transformed-text substrings), so its `.length` is in the same
        // code-unit space as `token.startIndex` and the offsets compose.
        let restOffset = token.startIndex + fitted.length;
        while (rest.length > 0) {
          const next = charBreak(ctx, rest, run, availableWidth);
          if (next.fitted.length === 0) {
            appendToken(lineGlyphs, rest[0]!, runIdx, restOffset);
            lineWidth += widthOf(rest[0]!, run);
            rest = rest.slice(1);
            restOffset += 1;
          } else {
            appendToken(lineGlyphs, next.fitted, runIdx, restOffset);
            lineWidth += widthOf(next.fitted, run);
            rest = next.remainder;
            restOffset += next.fitted.length;
          }
          if (rest.length > 0) flushLine();
        }
        continue;
      }

      flushLine();
      if (tokenWidth <= availableWidth) {
        appendToken(lineGlyphs, token.text, runIdx, token.startIndex);
        lineWidth += tokenWidth;
      } else {
        let rest = token.text;
        let restOffset = token.startIndex;
        while (rest.length > 0) {
          const next = charBreak(ctx, rest, run, availableWidth);
          if (next.fitted.length === 0) {
            appendToken(lineGlyphs, rest[0]!, runIdx, restOffset);
            lineWidth += widthOf(rest[0]!, run);
            rest = rest.slice(1);
            restOffset += 1;
          } else {
            appendToken(lineGlyphs, next.fitted, runIdx, restOffset);
            lineWidth += widthOf(next.fitted, run);
            rest = next.remainder;
            restOffset += next.fitted.length;
          }
          if (rest.length > 0) flushLine();
        }
      }
    }
  }

  flushLine();
  return lines;
}

function appendToken(
  buffer: PendingGlyph[],
  text: string,
  fromRun: number,
  startCharIndex: number,
): void {
  let i = 0;
  for (const ch of text) {
    buffer.push({ text: ch, fromRun, charIndex: startCharIndex + i });
    // PM offsets are JS code-unit based — match `text.length` semantics by
    // advancing by the code-unit length of each character.
    i += ch.length;
  }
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
    const sliced = glyphs.slice(start, i);
    const text = sliced.map((g) => g.text).join('');
    const source = sourceRuns[runIdx]!;
    // Each glyph's PM position is source.pmStart + its character index within
    // the source run. The slice may be a contiguous sub-range when wrap split
    // the source across lines.
    const firstCharIndex = sliced[0]!.charIndex;
    const lastGlyph = sliced[sliced.length - 1]!;
    const lastCharEndIndex = lastGlyph.charIndex + lastGlyph.text.length;
    setFont(ctx, source);
    // Build per-grapheme cumulative advances. One measureText call per
    // grapheme — for typical runs (≤100 graphemes) the cost is microseconds.
    // The last advance becomes the run's inlineSize/width, guaranteeing
    // agreement between glyphAdvances[last] and inlineSize.
    const graphemeStarts = graphemeBoundaries(text);
    const glyphAdvances: number[] = [];
    for (let g = 0; g < graphemeStarts.length; g++) {
      const end = g + 1 < graphemeStarts.length
        ? graphemeStarts[g + 1]!
        : text.length;
      const slice = text.slice(0, end);
      const advance = ctx.measureText(slice).width + g * source.letterSpacing;
      glyphAdvances.push(advance);
    }
    const measuredWidth = graphemeStarts.length === 0
      ? 0
      : glyphAdvances[glyphAdvances.length - 1]!;
    out.push({
      text,
      fontSize: source.fontSize,
      fontFamily: source.fontFamily,
      fontWeight: source.fontWeight,
      fontStyle: source.fontStyle,
      color: source.color,
      letterSpacing: source.letterSpacing,
      textDecoration: source.textDecoration,
      textCase: source.textCase,
      width: measuredWidth,
      height: source.lineHeightPx,
      textDecorationStyle: source.textDecorationStyle,
      textDecorationOffset: source.textDecorationOffset,
      textDecorationThickness: source.textDecorationThickness,
      textDecorationColor: source.textDecorationColor,
      textDecorationSkipInk: source.textDecorationSkipInk,
      hyperlink: source.hyperlink,
      pmStart: source.pmStart + firstCharIndex,
      pmEnd: source.pmStart + lastCharEndIndex,
      inlineSize: measuredWidth,
      blockSize: source.lineHeightPx,
      glyphAdvances,
      graphemeToCodeUnit: graphemeStarts,
      sourceText: text,
      graphemeToSourceCodeUnit: [],
      direction: 'ltr' as const,
    });
  }
  return out;
}

function setFont(
  ctx: { font: string },
  run: { fontWeight: number; fontSize: number; fontFamily: string; fontStyle: UnwrappedRun['fontStyle'] },
): void {
  ctx.font = buildCanvasFontString(run);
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
