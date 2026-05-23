import type {
  FontSlant,
  FontWeight,
  GlyphRun as SkiaShapedRun,
  TextStyle,
} from 'canvaskit-wasm';
import type * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { LayoutOptions } from '../types';
import { collectParagraphs, type Block } from '../layoutInternals/collectParagraphs';
import { extractRuns } from '../layoutInternals/extractRuns';
import { loadCanvasKit } from './loader';
import { getAllRegistered, waitForFirstFont } from './fontRegistry';
import type { SkiaGlyphRun, SkiaLine, SkiaParagraph } from './skiaParagraph';

/**
 * Per-source-run descriptor recorded as we feed text into the Skia builder.
 * `textStart` / `textEnd` are paragraph-LOCAL UTF-16 offsets; `pmStart` /
 * `pmEnd` are absolute PM source positions. Recorded for the post-build
 * mapping pass that translates Skia clusters back to PM.
 */
interface RunSpan {
  textStart: number;
  textEnd: number;
  pmStart: number;
  pmEnd: number;
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  color: string;
}

interface ParaSpan {
  pmStart: number;
  pmEnd: number;
  /** Paragraph-local length in UTF-16 code units (sum of run text lengths). */
  textLength: number;
  /** Offset of paragraph text start in the concatenated builder text. */
  builderStart: number;
  runs: RunSpan[];
}

/**
 * Build a Skia `Paragraph` from a Yjs `XmlFragment`.
 *
 * Pipeline:
 *   1. PM-serialize the fragment.
 *   2. Walk paragraphs via the shared `collectParagraphs` helper so the PM
 *      position model stays in lockstep with the existing layout pipeline.
 *   3. For each paragraph, push a `TextStyle` per run, call `addText(text)`,
 *      pop. Track running offsets so Skia clusters can be mapped back to PM
 *      source positions.
 *   4. `paragraphBuilder.build()` → `paragraph.layout(boxWidth)` →
 *      `paragraph.getShapedLines()` for per-line glyph data.
 *
 * The returned `SkiaParagraph` owns the underlying `Paragraph` instance —
 * callers must release it via `paragraph.delete()` when finished. The
 * `ParagraphBuilder` + `TypefaceFontProvider` allocated here are released
 * before returning.
 */
export async function buildSkiaParagraph(
  fragment: Y.XmlFragment,
  options: LayoutOptions,
): Promise<SkiaParagraph> {
  const ck = await loadCanvasKit();
  // See `skiaRunShape.ts` — block until the host app has registered a font
  // so the font provider built below isn't empty (which would silently
  // produce zero glyphs).
  await waitForFirstFont();
  const json = yXmlFragmentToProsemirrorJSON(fragment) as Block;

  // Build a per-call font provider sourced from the shared registry. Cheap
  // to create (an empty `TypefaceFontProvider` plus N `registerFont` calls);
  // released before returning. The provider lets ParagraphBuilder resolve
  // `TextStyle.fontFamilies` to registered typefaces.
  const fontProvider = ck.TypefaceFontProvider.Make();
  for (const entry of getAllRegistered()) {
    fontProvider.registerFont(entry.buffer, entry.family);
  }

  // `auto-height` and `fixed` wrap at boxWidth; `auto-width` and `auto-both`
  // render single-line / no-wrap. `layout(Infinity)` is documented as
  // undefined behaviour, so we use a very-large pixel sentinel instead.
  const shouldWrap = options.autoResize === 'fixed' || options.autoResize === 'auto-height';
  const wrapWidth = shouldWrap ? Math.max(0, options.boxWidth) : LARGE_WIDTH;

  // Default paragraph style — per-run fonts/sizes come from `TextStyle`
  // pushes below. We do our own paragraph alignment in the post-Skia
  // pipeline today, so leave Skia's default alignment.
  const paragraphStyle = new ck.ParagraphStyle({
    textStyle: { color: ck.BLACK, fontSize: 16 },
    maxLines: options.maxLines ?? undefined,
  });

  const builder = ck.ParagraphBuilder.MakeFromFontProvider(paragraphStyle, fontProvider);

  const paragraphs = collectParagraphs(json);
  const paraSpans: ParaSpan[] = [];
  let builderCursor = 0;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const { block, pmContentStart } = paragraphs[pIdx]!;
    const runs = extractRuns(block, pmContentStart);

    const span: ParaSpan = {
      pmStart: pmContentStart,
      pmEnd: pmContentStart,
      textLength: 0,
      builderStart: builderCursor,
      runs: [],
    };

    let localCursor = 0;
    for (const run of runs) {
      // `new ck.TextStyle({...})` fills out all optional fields with sensible
      // defaults — required because the Embind wrapper complains about any
      // undefined float/enum field at the wire boundary. A raw object literal
      // throws `TypeError: Missing field: "<name>"` for the first missing one.
      const textStyle: TextStyle = new ck.TextStyle({
        color: ck.parseColorString(normalizeColor(run.color)),
        fontFamilies: [run.fontFamily],
        fontSize: run.fontSize,
        fontStyle: {
          weight: weightToSkia(ck.FontWeight, run.fontWeight),
          slant: run.fontStyle === 'italic' ? ck.FontSlant.Italic : ck.FontSlant.Upright,
        },
        heightMultiplier: run.lineHeightPx / Math.max(1, run.fontSize),
        letterSpacing: run.letterSpacing,
      });
      builder.pushStyle(textStyle);
      builder.addText(run.text);
      builder.pop();

      const textEnd = localCursor + run.text.length;
      span.runs.push({
        textStart: localCursor,
        textEnd,
        pmStart: run.pmStart,
        pmEnd: run.pmEnd,
        text: run.text,
        fontFamily: run.fontFamily,
        fontSize: run.fontSize,
        fontWeight: run.fontWeight,
        italic: run.fontStyle === 'italic',
        color: run.color,
      });
      localCursor = textEnd;
      span.pmEnd = run.pmEnd;
    }
    span.textLength = localCursor;
    builderCursor += localCursor;
    paraSpans.push(span);

    // Hard break between paragraphs. The final paragraph does NOT receive a
    // trailing break — `\n` would create a phantom empty trailing line.
    if (pIdx < paragraphs.length - 1) {
      builder.addText('\n');
      builderCursor += 1;
    }
  }

  const paragraph = builder.build();
  paragraph.layout(wrapWidth);

  const shapedLines = paragraph.getShapedLines();
  const lineMetrics = paragraph.getLineMetrics();

  const lines: SkiaLine[] = [];
  let totalBlock = 0;
  let maxInline = 0;
  for (let i = 0; i < shapedLines.length; i++) {
    const sl = shapedLines[i]!;
    const lm = lineMetrics[i];
    const startMap = paragraphForOffset(sl.textRange.first, paraSpans);
    const endMap = paragraphForOffset(sl.textRange.last, paraSpans);

    const runs: SkiaGlyphRun[] = [];
    let lineInline = 0;
    for (const skRun of sl.runs) {
      const built = buildGlyphRun(skRun, paraSpans);
      if (built !== null) {
        runs.push(built);
        lineInline += built.inlineSize;
      }
    }

    const blockSize = lm ? lm.height : Math.max(0, sl.bottom - sl.top);
    const baseline = lm ? lm.baseline - sl.top : sl.baseline - sl.top;
    const pmStart = pmForBuilderOffset(sl.textRange.first, paraSpans);
    const pmEnd = pmForBuilderOffset(sl.textRange.last, paraSpans);
    const lineIsFirstOfPara = sl.textRange.first === startMap.builderStart;
    const lineIsLastOfPara = sl.textRange.last >= endMap.builderStart + endMap.textLength;

    lines.push({
      runs,
      baseline,
      blockSize,
      inlineSize: lineInline,
      blockStart: totalBlock,
      isFirstLineOfParagraph: lineIsFirstOfPara,
      isLastLineOfParagraph: lineIsLastOfPara,
      pmStart,
      pmEnd,
    });
    totalBlock += blockSize;
    if (lineInline > maxInline) maxInline = lineInline;
  }

  const truncated = paragraph.didExceedMaxLines();

  // Release the builder + provider. The paragraph itself is returned to the
  // caller — its lifetime is owned by `SkiaParagraph.paragraph` consumers.
  builder.delete();
  fontProvider.delete?.();

  return {
    lines,
    inlineSize: maxInline,
    blockSize: totalBlock,
    truncated,
    paragraph,
  };
}

// `layout(Number.POSITIVE_INFINITY)` is undefined per CanvasKit docs; use a
// very-large pixel sentinel for no-wrap modes.
const LARGE_WIDTH = 1e7;

/**
 * Map a builder-relative text offset to the paragraph it belongs to. Walks
 * the para-span table, accumulating `(textLength + 1-for-separator)` per
 * paragraph until the offset lands inside one.
 */
function paragraphForOffset(offset: number, paraSpans: readonly ParaSpan[]): ParaSpan {
  for (const span of paraSpans) {
    if (offset < span.builderStart + span.textLength + 1) {
      return span;
    }
  }
  return paraSpans[paraSpans.length - 1]!;
}

/**
 * Convert a builder-relative offset (UTF-16 code units, where paragraphs are
 * separated by `\n`) to an absolute PM source position. Each paragraph's
 * builder text maps linearly into its PM range via the per-run table.
 */
function pmForBuilderOffset(offset: number, paraSpans: readonly ParaSpan[]): number {
  const span = paragraphForOffset(offset, paraSpans);
  const local = Math.max(0, offset - span.builderStart);
  if (local <= 0) return span.pmStart;
  for (const run of span.runs) {
    if (local <= run.textEnd) {
      const within = Math.max(0, local - run.textStart);
      return run.pmStart + within;
    }
  }
  return span.pmEnd;
}

/**
 * Look up the source-run covering a builder-relative offset. Returns the
 * first run when none match (e.g. offset 0 of an empty paragraph).
 */
function sourceRunFor(offset: number, paraSpans: readonly ParaSpan[]): RunSpan | null {
  const span = paragraphForOffset(offset, paraSpans);
  if (span.runs.length === 0) return null;
  const local = offset - span.builderStart;
  for (const run of span.runs) {
    if (local >= run.textStart && local < run.textEnd) return run;
  }
  return span.runs[span.runs.length - 1]!;
}

/**
 * Reconstruct the source text slice for a `[startOffset, endOffset)` range
 * by concatenating source-run text within the bracketing paragraphs. Skia
 * MAY have applied shaping substitutions internally, but the SOURCE text is
 * what callers (atlas keys, future selection rects) want.
 */
function sliceBuilderText(
  startOffset: number,
  endOffset: number,
  paraSpans: readonly ParaSpan[],
): string {
  if (endOffset <= startOffset) return '';
  let out = '';
  let cursor = startOffset;
  while (cursor < endOffset) {
    const span = paragraphForOffset(cursor, paraSpans);
    const spanEnd = span.builderStart + span.textLength;
    const localStart = Math.max(0, cursor - span.builderStart);
    const localEnd = Math.min(span.textLength, endOffset - span.builderStart);
    for (const run of span.runs) {
      const sliceFrom = Math.max(run.textStart, localStart);
      const sliceTo = Math.min(run.textEnd, localEnd);
      if (sliceTo > sliceFrom) {
        out += run.text.slice(sliceFrom - run.textStart, sliceTo - run.textStart);
      }
    }
    // Skip past the paragraph separator if there is one.
    cursor = spanEnd + 1;
  }
  return out;
}

function buildGlyphRun(
  skRun: SkiaShapedRun,
  paraSpans: readonly ParaSpan[],
): SkiaGlyphRun | null {
  const glyphs = Array.from(skRun.glyphs);
  if (glyphs.length === 0) return null;

  // `positions` is alternating x0,y0,x1,y1,...,xN,yN with one trailing pair
  // marking "after last glyph". Derive per-glyph advances from successive
  // positions.
  const positions = skRun.positions;
  const advancesX: number[] = [];
  const advancesY: number[] = [];
  for (let g = 0; g < glyphs.length; g++) {
    const x0 = positions[g * 2] ?? 0;
    const y0 = positions[g * 2 + 1] ?? 0;
    const x1 = positions[(g + 1) * 2] ?? x0;
    const y1 = positions[(g + 1) * 2 + 1] ?? y0;
    advancesX.push(x1 - x0);
    advancesY.push(y1 - y0);
  }

  // `offsets` is one entry per glyph + a sentinel; each entry is the
  // builder-wide cluster start in UTF-16 code units.
  const offsets = skRun.offsets;
  const firstOffset = offsets[0] ?? 0;
  const lastOffset = offsets[glyphs.length] ?? firstOffset + glyphs.length;

  const clusters: number[] = [];
  for (let g = 0; g < glyphs.length; g++) {
    // Re-base clusters to be run-local (0..text.length) so downstream
    // consumers don't need the builder-offset context.
    const raw = offsets[g] ?? firstOffset;
    clusters.push(Math.max(0, raw - firstOffset));
  }

  const sourceRun = sourceRunFor(firstOffset, paraSpans);
  const text = sliceBuilderText(firstOffset, lastOffset, paraSpans);
  const pmStart = pmForBuilderOffset(firstOffset, paraSpans);
  const pmEnd = pmForBuilderOffset(lastOffset, paraSpans);

  // Fall back to defaults if no source run matched (e.g. lines containing
  // only the `\n` separator). Should not happen for content runs in well-
  // formed input but keeps the adapter robust.
  return {
    text,
    glyphIds: glyphs,
    advancesX,
    advancesY,
    clusters,
    fontFamily: sourceRun?.fontFamily ?? 'Inter',
    fontSize: sourceRun?.fontSize ?? skRun.size,
    fontWeight: sourceRun?.fontWeight ?? 400,
    italic: sourceRun?.italic ?? skRun.fakeItalic,
    color: sourceRun?.color ?? '#000000',
    pmStart,
    pmEnd,
    inlineSize: advancesX.reduce((s, a) => s + a, 0),
  };
}

/**
 * CSS color string normalizer. `parseColorString` accepts hex / named /
 * functional notations; we only intervene when the input is `rgba(...)` with
 * alpha 0..1 in the standard form (already supported) or a 3-digit hex.
 *
 * Today this is a passthrough — kept as an extension point if we encounter
 * inputs CanvasKit doesn't parse. Most LayoutRun colors are 6-digit hex.
 */
function normalizeColor(color: string): string {
  return color || '#000000';
}

/**
 * Map a numeric CSS weight (100..900 in steps of 100) onto Skia's
 * `FontWeight` enum. Skia's `FontWeight` is an `EmbindEnumEntity` keyed by
 * name; numeric weights aren't directly addressable, so we pick the closest
 * enum slot. Variable fonts can interpolate via `fontVariations` axes —
 * future task.
 */
function weightToSkia(
  fw: {
    Invisible: FontWeight; Thin: FontWeight; ExtraLight: FontWeight; Light: FontWeight;
    Normal: FontWeight; Medium: FontWeight; SemiBold: FontWeight; Bold: FontWeight;
    ExtraBold: FontWeight; Black: FontWeight; ExtraBlack: FontWeight;
  },
  weight: number,
): FontWeight {
  if (weight <= 100) return fw.Thin;
  if (weight <= 200) return fw.ExtraLight;
  if (weight <= 300) return fw.Light;
  if (weight <= 400) return fw.Normal;
  if (weight <= 500) return fw.Medium;
  if (weight <= 600) return fw.SemiBold;
  if (weight <= 700) return fw.Bold;
  if (weight <= 800) return fw.ExtraBold;
  if (weight <= 900) return fw.Black;
  return fw.ExtraBlack;
}

// `FontSlant` type re-exported for clarity in tests / downstream consumers.
export type { FontSlant };
