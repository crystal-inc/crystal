import type { LayoutRun } from './types';
import { applyTextCase, approximateGraphemeAdvances, getMeasureContext, measureRunWidth } from './measure';
import { buildCanvasFontString } from './fontString';
import { graphemeBoundaries } from './graphemeBoundaries';
import type { GeometryProjectionEnvironment } from '../../geometry-projection/environment';

// Note: `widthOf` and `charBreak` measure already-transformed text (post-textCase).
// Callers route through `buildRunSourceMap` → `tokenize(transformedText)` so the
// `text` argument is in the transformed-text coordinate space; re-applying
// `applyTextCase` here would be redundant work in a hot loop (wrap + binary-search
// charBreak). Keep these helpers transform-free.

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
 * Per-source-run cached info: the transformed text (post-textCase) and a
 * mapping from each transformed code-unit offset back to the corresponding
 * source code-unit offset.
 *
 * The mapping has length `transformedText.length + 1`. For length-changing
 * transforms (e.g. 'ß' → 'SS'), multiple transformed offsets can map to the
 * same source offset. The sentinel at index `transformedText.length` is the
 * source text's full length — `sourceText.length`.
 */
interface RunSourceMap {
  transformedText: string;
  /** transformed code-unit offset → source code-unit offset. */
  transformedToSource: number[];
}

/**
 * Build the per-source-run mapping by walking source graphemes, applying the
 * textCase transform per-grapheme, and assigning the source-grapheme start to
 * every transformed code unit it produces.
 *
 * This is exact for character-wise transforms (upper / lower, including
 * length-changing 'ß' → 'SS', 'i' → 'İ'). For non-character-wise transforms
 * (e.g. 'title' which uses word boundaries), per-grapheme application may
 * disagree with whole-string `applyTextCase`. The caller falls back to the
 * whole-string transformed text and a parallel grapheme map in those cases
 * (see `buildRunSourceMap`).
 */
function buildRunSourceMap(
  sourceText: string,
  textCase: string,
  environment?: GeometryProjectionEnvironment,
): RunSourceMap {
  if (sourceText.length === 0) {
    return { transformedText: '', transformedToSource: [0] };
  }
  const wholeTransformed = applyTextCase(sourceText, textCase);
  const sourceGraphemeStarts = graphemeBoundaries(
    sourceText,
    environment?.segmentGraphemes,
  );
  // Per-grapheme assembly. Cheap and gives us an exact code-unit map for
  // character-wise transforms.
  const pieces: string[] = [];
  const transformedToSource: number[] = [];
  for (let s = 0; s < sourceGraphemeStarts.length; s++) {
    const srcStart = sourceGraphemeStarts[s]!;
    const srcEnd = s + 1 < sourceGraphemeStarts.length
      ? sourceGraphemeStarts[s + 1]!
      : sourceText.length;
    const transformedGrapheme = applyTextCase(sourceText.slice(srcStart, srcEnd), textCase);
    pieces.push(transformedGrapheme);
    for (let i = 0; i < transformedGrapheme.length; i++) {
      transformedToSource.push(srcStart);
    }
  }
  transformedToSource.push(sourceText.length);
  const perGraphemeTransformed = pieces.join('');
  // If per-grapheme assembly equals whole-string transform, use that mapping.
  // Otherwise (e.g. 'title' uses word boundaries non-locally), fall back to
  // the whole-string transform and build a parallel grapheme-based map so
  // grapheme counts still agree with whole-string behavior.
  if (perGraphemeTransformed === wholeTransformed) {
    return { transformedText: perGraphemeTransformed, transformedToSource };
  }
  // Fallback: use whole-string transform; assume 1:1 grapheme correspondence
  // (true for 'title' and similar boundary-based transforms which don't change
  // grapheme count). Map each transformed grapheme back to the matching source
  // grapheme's start offset.
  const wholeGraphemeStarts = graphemeBoundaries(
    wholeTransformed,
    environment?.segmentGraphemes,
  );
  const fallbackMap: number[] = new Array(wholeTransformed.length + 1);
  let g = 0;
  for (let i = 0; i < wholeTransformed.length; i++) {
    while (
      g + 1 < wholeGraphemeStarts.length &&
      i >= wholeGraphemeStarts[g + 1]!
    ) {
      g++;
    }
    // If grapheme counts differ (very rare for boundary-based transforms),
    // saturate at the last source grapheme.
    const srcGraphemeIdx = Math.min(g, sourceGraphemeStarts.length - 1);
    fallbackMap[i] = sourceGraphemeStarts[srcGraphemeIdx]!;
  }
  fallbackMap[wholeTransformed.length] = sourceText.length;
  return { transformedText: wholeTransformed, transformedToSource: fallbackMap };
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
  environment?: GeometryProjectionEnvironment,
): WrappedLine[] {
  if (runs.length === 0) {
    return [{ runs: [] }];
  }

  const ctx = environment?.createMeasureContext() ?? getMeasureContext();
  const lines: WrappedLine[] = [];
  let lineGlyphs: PendingGlyph[] = [];
  let lineWidth = 0;
  // Per-source-run cached transformed text + transformed→source code-unit map.
  // Built lazily, indexed by the source run's position in `runs`. Used by
  // `buildRunsFromGlyphs` to derive `sourceText` and `graphemeToSourceCodeUnit`
  // for each LayoutRun slice.
  const sourceMaps: RunSourceMap[] = new Array(runs.length);

  const flushLine = (trimTrailingWhitespace = true): void => {
    let glyphs = lineGlyphs;
    if (trimTrailingWhitespace) {
      // Soft-wrapped lines drop trailing whitespace (CSS `white-space: normal`).
      // A space that fit right at the wrap point would otherwise inflate the
      // line's inlineSize — shifting center / right alignment — and extend the
      // line's pmEnd so a select-to-line-end over-highlights the dangling space.
      let end = glyphs.length;
      while (end > 0 && /^\s+$/.test(glyphs[end - 1]!.text)) end--;
      if (end < glyphs.length) glyphs = glyphs.slice(0, end);
    }
    lines.push({
      runs: buildRunsFromGlyphs(glyphs, runs, sourceMaps, environment),
    });
    lineGlyphs = [];
    lineWidth = 0;
  };

  const widthOf = (text: string, run: UnwrappedRun): number => {
    setFont(ctx, run);
    return measureRunWidth(
      ctx,
      text,
      run.letterSpacing,
      environment?.segmentGraphemes,
    );
  };

  for (let runIdx = 0; runIdx < runs.length; runIdx++) {
    const run = runs[runIdx]!;
    const runSourceMap = buildRunSourceMap(
      run.text,
      run.textCase,
      environment,
    );
    sourceMaps[runIdx] = runSourceMap;
    const transformedText = runSourceMap.transformedText;
    const tokens = tokenize(transformedText);

    for (const token of tokens) {
      const tokenWidth = widthOf(token.text, run);
      // buildRunsFromGlyphs lays out a source run's glyphs with a letterSpacing
      // gap between EVERY consecutive grapheme — including across the whitespace
      // boundaries `tokenize` split on. So a token appended after another glyph
      // of the SAME run on this line costs one extra letterSpacing gap the
      // per-token width doesn't include. Counting it keeps the fit check in
      // step with the final laid-out width (no-op when letterSpacing is 0 or at
      // a run boundary), so a line no longer accepts slightly too much text.
      const prevGlyph = lineGlyphs[lineGlyphs.length - 1];
      const joiningLS = prevGlyph && prevGlyph.fromRun === runIdx ? run.letterSpacing : 0;

      if (lineWidth + joiningLS + tokenWidth <= availableWidth) {
        appendToken(
          lineGlyphs,
          token.text,
          runIdx,
          token.startIndex,
          environment,
        );
        lineWidth += joiningLS + tokenWidth;
        continue;
      }

      if (token.isWhitespace) {
        flushLine();
        continue;
      }

      if (lineGlyphs.length === 0) {
        const { fitted, remainder } = charBreak(
          ctx,
          token.text,
          run,
          availableWidth,
          environment,
        );
        if (fitted.length > 0) {
          appendToken(
            lineGlyphs,
            fitted,
            runIdx,
            token.startIndex,
            environment,
          );
          lineWidth += widthOf(fitted, run);
          flushLine();
        }
        let rest = remainder;
        // `fitted` is a prefix-slice of the same string as `token.text` (both
        // are transformed-text substrings), so its `.length` is in the same
        // code-unit space as `token.startIndex` and the offsets compose.
        let restOffset = token.startIndex + fitted.length;
        while (rest.length > 0) {
          const next = charBreak(ctx, rest, run, availableWidth, environment);
          if (next.fitted.length === 0) {
            appendToken(
              lineGlyphs,
              rest[0]!,
              runIdx,
              restOffset,
              environment,
            );
            lineWidth += widthOf(rest[0]!, run);
            rest = rest.slice(1);
            restOffset += 1;
          } else {
            appendToken(
              lineGlyphs,
              next.fitted,
              runIdx,
              restOffset,
              environment,
            );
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
        appendToken(
          lineGlyphs,
          token.text,
          runIdx,
          token.startIndex,
          environment,
        );
        lineWidth += tokenWidth;
      } else {
        let rest = token.text;
        let restOffset = token.startIndex;
        while (rest.length > 0) {
          const next = charBreak(ctx, rest, run, availableWidth, environment);
          if (next.fitted.length === 0) {
            appendToken(
              lineGlyphs,
              rest[0]!,
              runIdx,
              restOffset,
              environment,
            );
            lineWidth += widthOf(rest[0]!, run);
            rest = rest.slice(1);
            restOffset += 1;
          } else {
            appendToken(
              lineGlyphs,
              next.fitted,
              runIdx,
              restOffset,
              environment,
            );
            lineWidth += widthOf(next.fitted, run);
            rest = next.remainder;
            restOffset += next.fitted.length;
          }
          if (rest.length > 0) flushLine();
        }
      }
    }
  }

  // Final line keeps its trailing whitespace — only SOFT-WRAPPED lines hang it.
  // This preserves the caret/selection position at the very end of the doc
  // (a user's trailing spaces stay addressable).
  flushLine(false);
  return lines;
}

function appendToken(
  buffer: PendingGlyph[],
  text: string,
  fromRun: number,
  startCharIndex: number,
  environment?: GeometryProjectionEnvironment,
): void {
  const boundaries = graphemeBoundaries(
    text,
    environment?.segmentGraphemes,
  );
  for (let index = 0; index < boundaries.length; index += 1) {
    const start = boundaries[index]!;
    const end = boundaries[index + 1] ?? text.length;
    buffer.push({
      text: text.slice(start, end),
      fromRun,
      charIndex: startCharIndex + start,
    });
  }
}

function buildRunsFromGlyphs(
  glyphs: PendingGlyph[],
  sourceRuns: UnwrappedRun[],
  sourceMaps: RunSourceMap[],
  environment?: GeometryProjectionEnvironment,
): LayoutRun[] {
  if (glyphs.length === 0) return [];
  const ctx = environment?.createMeasureContext() ?? getMeasureContext();
  const out: LayoutRun[] = [];
  let i = 0;
  while (i < glyphs.length) {
    const start = i;
    const runIdx = glyphs[start]!.fromRun;
    while (i < glyphs.length && glyphs[i]!.fromRun === runIdx) i++;
    const sliced = glyphs.slice(start, i);
    const text = sliced.map((g) => g.text).join('');
    const source = sourceRuns[runIdx]!;
    const sourceMap = sourceMaps[runIdx]!;
    // Each glyph's PM position is source.pmStart + its character index within
    // the source run. The slice may be a contiguous sub-range when wrap split
    // the source across lines.
    const firstCharIndex = sliced[0]!.charIndex;
    const lastGlyph = sliced[sliced.length - 1]!;
    const lastCharEndIndex = lastGlyph.charIndex + lastGlyph.text.length;
    setFont(ctx, source);
    // Per-grapheme cumulative advances (shared with truncate.ts's rebuildRun
    // via the single source in measure.ts — the two must agree glyph-for-glyph).
    const { graphemeStarts, glyphAdvances, inlineSize: measuredWidth } =
      approximateGraphemeAdvances(
        ctx,
        text,
        source.letterSpacing,
        environment?.segmentGraphemes,
      );
    // Derive the source slice corresponding to this transformed slice. The
    // transformed→source map gives us source code-unit offsets for the
    // transformed slice endpoints. For each grapheme of the LayoutRun's
    // (transformed) text, look up its source offset and store it relative to
    // the LayoutRun's `sourceText` start.
    const srcStart = sourceMap.transformedToSource[firstCharIndex] ?? 0;
    const srcEnd = sourceMap.transformedToSource[lastCharEndIndex] ?? source.text.length;
    const sourceText = source.text.slice(srcStart, srcEnd);
    const graphemeToSourceCodeUnit = computeGraphemeToSourceCodeUnit(
      graphemeStarts,
      sourceMap,
      firstCharIndex,
      srcStart,
    );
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
      textDecorationStyle: source.textDecorationStyle,
      textDecorationOffset: source.textDecorationOffset,
      textDecorationThickness: source.textDecorationThickness,
      textDecorationColor: source.textDecorationColor,
      textDecorationSkipInk: source.textDecorationSkipInk,
      hyperlink: source.hyperlink,
      // pm* are in SOURCE document code units, NOT transformed text code
      // units. firstCharIndex / lastCharEndIndex index into the transformed
      // text; we route them through `transformedToSource` so length-changing
      // textCase transforms ('ß' → 'SS') don't make pmEnd overshoot the
      // actual source PM range.
      pmStart: source.pmStart + srcStart,
      pmEnd: source.pmStart + srcEnd,
      inlineSize: measuredWidth,
      blockSize: source.lineHeightPx,
      glyphAdvances,
      graphemeToCodeUnit: graphemeStarts,
      sourceText,
      graphemeToSourceCodeUnit,
      direction: 'ltr' as const,
    });
  }
  return out;
}

/**
 * For each grapheme of the LayoutRun's (transformed) text, return the source
 * code-unit offset where it begins, expressed relative to the LayoutRun's
 * `sourceText` start.
 *
 * `graphemeStarts` are code-unit offsets within the LayoutRun's transformed
 * `text`. Adding `transformedSliceStart` lifts them into the source run's
 * full transformed-text coordinate space, where `sourceMap.transformedToSource`
 * does the lookup; subtracting `sourceSliceStart` re-localizes to the
 * LayoutRun's `sourceText`.
 */
function computeGraphemeToSourceCodeUnit(
  graphemeStarts: readonly number[],
  sourceMap: RunSourceMap,
  transformedSliceStart: number,
  sourceSliceStart: number,
): number[] {
  const out: number[] = [];
  for (let g = 0; g < graphemeStarts.length; g++) {
    const transformedOffset = transformedSliceStart + graphemeStarts[g]!;
    const sourceOffset = sourceMap.transformedToSource[transformedOffset] ?? sourceSliceStart;
    out.push(sourceOffset - sourceSliceStart);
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
  environment?: GeometryProjectionEnvironment,
): { fitted: string; remainder: string } {
  if (text.length === 0) return { fitted: '', remainder: '' };
  setFont(ctx, run);
  // Break ONLY at grapheme boundaries so a surrogate pair (astral emoji) or a
  // combining / ZWJ cluster is never split across lines — a raw code-unit cut
  // would leave a lone surrogate that renders as a .notdef box. `grapheme
  // Boundaries` returns grapheme START offsets; the valid cut points are those
  // starts past 0, plus the string end.
  const starts = graphemeBoundaries(text, environment?.segmentGraphemes);
  const cuts: number[] = [];
  for (let i = 1; i < starts.length; i++) cuts.push(starts[i]!);
  cuts.push(text.length);
  // Largest cut whose prefix still fits. Prefix width is monotonic in cut, so
  // binary-search over the cut list.
  let lo = 0;
  let hi = cuts.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const w = measureRunWidth(
      ctx,
      text.slice(0, cuts[mid]!),
      run.letterSpacing,
      environment?.segmentGraphemes,
    );
    if (w <= availableWidth) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // Nothing fits — force-emit the first WHOLE grapheme (cuts[0]) so the caller
  // always makes progress (no infinite loop on a single too-wide grapheme)
  // without splitting it into lone surrogates.
  const cut = best === -1 ? cuts[0]! : cuts[best]!;
  return { fitted: text.slice(0, cut), remainder: text.slice(cut) };
}
