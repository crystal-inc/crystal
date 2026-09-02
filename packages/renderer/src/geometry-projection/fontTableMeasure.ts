import * as hb from 'harfbuzzjs';
import {
  LETTER_SPACING_UNITS,
  LINE_HEIGHT_UNITS,
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_CONTAINER_OFFSETS,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_PARAGRAPH_OFFSETS,
  TEXT_SPAN_OFFSETS,
  TEXT_SPAN_RECORD_SIZE,
} from '../render-core/generated/deltaLayoutV2';
import { APPROXIMATE_BASELINE_RATIO, APPROXIMATE_LINE_HEIGHT_RATIO } from '../shapes/text/measure';
import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../text-metrics/types';
import type { TextMeasureContext } from './environment';

/** Identity of this measurement profile, for the projection environment hash. */
export const FONT_TABLE_MEASURE_PROFILE_ID = 'harfbuzz-font-table' as const;
export const FONT_TABLE_MEASURE_PROFILE_VERSION = '1' as const;

/** One font face a candidate supplies, as the resource bundle carries it. */
export interface MeasurableFontFace {
  /**
   * Content hash of `bytes`. Keys the process-wide prepared-face cache, so two candidates carrying
   * the same font pay for its preparation once. The resource bundle already computes one.
   */
  readonly cacheKey: string;
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
}

/**
 * The text names a family the bundle does not carry, or a font string this pipeline never writes.
 *
 * This throws instead of estimating because an estimate is a number nobody can check: the layout
 * solver would place text against a width no font produced, and the screen would be wrong in a way
 * no downstream gate can attribute.
 */
export class MissingFontFaceError extends Error {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;

  constructor(family: string, weight: number, italic: boolean) {
    super(`no supplied font face for ${family} ${weight}${italic ? ' italic' : ''}`);
    this.name = 'MissingFontFaceError';
    this.family = family;
    this.weight = weight;
    this.italic = italic;
  }
}

/**
 * The face resolved, but its bytes are not a font HarfBuzz can measure.
 *
 * HarfBuzz does not fail on garbage — it falls back to a nominal advance and returns a plausible
 * number. The sentinel bytes this codebase used to ship (`[70,48,4,0]`) measure within 3% of real
 * Inter that way, while carrying no `head` table and zero mapped codepoints.
 */
export class UnusableFontFaceError extends Error {
  readonly family: string;

  constructor(family: string) {
    super(`font face for ${family} is not a usable font`);
    this.name = 'UnusableFontFaceError';
    this.family = family;
  }
}

interface ParsedFont {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly sizePx: number;
}

/**
 * Parse the shorthand `buildCanvasFontString` writes: `[italic ]<weight> <size>px "<family>", …`.
 * Not a general CSS parser — it reads exactly what this codebase writes, and refuses anything else
 * rather than inventing a default.
 */
function parseFontShorthand(value: string): ParsedFont | null {
  const match = /^(?:(italic|normal)\s+)?(\d{2,4})\s+(\d+(?:\.\d+)?)px\s+(.+)$/u.exec(
    value.trim(),
  );
  if (match === null) return null;
  const [, style, weight, size, families] = match;
  // Split the fallback list FIRST, then unquote. The reverse order leaves a trailing quote on the
  // family name and every lookup misses.
  const first = (families ?? '').split(',')[0]!.trim();
  const family = first.replace(/^["']|["']$/gu, '').trim();
  if (family.length === 0) return null;
  return {
    family,
    weight: Number(weight),
    italic: style === 'italic',
    sizePx: Number(size),
  };
}

/** Exact italic+weight, else nearest weight with matching italic, else nearest weight. */
function selectFace(
  faces: readonly MeasurableFontFace[],
  request: ParsedFont,
): MeasurableFontFace | null {
  const family = faces.filter(
    (face) => face.family.toLowerCase() === request.family.toLowerCase(),
  );
  if (family.length === 0) return null;
  const italicMatched = family.filter((face) => face.italic === request.italic);
  const pool = italicMatched.length > 0 ? italicMatched : family;
  let best = pool[0]!;
  for (const face of pool) {
    if (Math.abs(face.weight - request.weight) < Math.abs(best.weight - request.weight)) {
      best = face;
    }
  }
  return best;
}

interface PreparedFace {
  readonly face: hb.Face;
  readonly upem: number;
  readonly hasWeightAxis: boolean;
}

/** Minimum mapped codepoints a real text face carries. Inter has 2857; the sentinel bytes have 0. */
const MIN_USABLE_CODEPOINTS = 16;

/**
 * `hb.Face` has no glyph-count member in harfbuzzjs 1.6.0. These two accessors do discriminate,
 * measured against both inputs: real Inter gives a `head` table and 2857 codepoints, while
 * `[70,48,4,0]` gives `undefined` and 0.
 */
function prepare(entry: MeasurableFontFace): PreparedFace {
  let face: hb.Face;
  try {
    // `Blob` declares `ArrayBuffer`, and a `Uint8Array` may be a view over a larger buffer, so the
    // bytes are copied into a buffer of exactly this face's length. `prepare` is cached per content
    // hash, so the copy happens once per font per process.
    face = new hb.Face(new hb.Blob(new Uint8Array(entry.bytes).buffer), 0);
  } catch {
    throw new UnusableFontFaceError(entry.family);
  }
  let usable = false;
  try {
    usable =
      face.referenceTable('head') !== undefined &&
      face.collectUnicodes().length >= MIN_USABLE_CODEPOINTS;
  } catch {
    usable = false;
  }
  if (!usable) throw new UnusableFontFaceError(entry.family);
  let hasWeightAxis = false;
  try {
    hasWeightAxis = Object.hasOwn(face.getAxisInfos(), 'wght');
  } catch {
    hasWeightAxis = false;
  }
  return { face, upem: face.upem, hasWeightAxis };
}

/**
 * Process-wide, keyed by content hash. A factory closure would not do: the projection environment
 * is rebuilt per request, so a closure-scoped cache prepares every face again on every request and
 * the WASM heap it allocates is never reclaimed — harfbuzzjs exposes no `destroy()` and its
 * `FinalizationRegistry` does not fire in practice.
 */
const preparedByCacheKey = new Map<string, PreparedFace>();

/** Test-only. The cache regression cannot be observed through measured widths. */
export function preparedFaceCount(): number {
  return preparedByCacheKey.size;
}

/**
 * Resolve `(family, weight, italic)` to a prepared face from `faces`, going through the
 * module-scope prepared-face cache. Shared by {@link createFontTableMeasureContextFactory} and
 * {@link createFontTableTextLayoutMetricsProvider} so face resolution and its cache stay in one
 * place.
 */
function resolveFace(
  faces: readonly MeasurableFontFace[],
  family: string,
  weight: number,
  italic: boolean,
): PreparedFace {
  const selected = selectFace(faces, { family, weight, italic, sizePx: 0 });
  if (selected === null) {
    throw new MissingFontFaceError(family, weight, italic);
  }
  let entry = preparedByCacheKey.get(selected.cacheKey);
  if (entry === undefined) {
    entry = prepare(selected);
    preparedByCacheKey.set(selected.cacheKey, entry);
  }
  return entry;
}

/**
 * Shape `text` at `sizePx` against `entry`, applying its `wght` variation axis when the face
 * carries one. Returns the total shaped advance in px. Shared by
 * {@link createFontTableMeasureContextFactory} and {@link createFontTableTextLayoutMetricsProvider}.
 */
function shapeAdvancePx(
  entry: PreparedFace,
  weight: number,
  sizePx: number,
  text: string,
): number {
  if (text.length === 0) return 0;
  const font = new hb.Font(entry.face);
  font.setScale(entry.upem, entry.upem);
  if (entry.hasWeightAxis) {
    font.setVariations([new hb.Variation('wght', weight)]);
  }
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  let advance = 0;
  for (const position of buffer.getGlyphPositions()) advance += position.xAdvance;
  return (advance / entry.upem) * sizePx;
}

/**
 * Build the factory an EXPLICIT projection environment installs as `createMeasureContext`.
 *
 * **Narrowed by CRY-165, and this is the whole of what it is for.** A Canvas-2D-shaped
 * `measureText` is no longer any part of how a text node is SIZED — that is
 * `TextLayoutMetricsProvider`, the same layout that paints the glyphs. What still needs a
 * `TextMeasureContext` is the in-thread `layoutTextDoc` position pipeline, and the one production
 * caller that reaches it without a browser is the offline candidate scorer: it has font tables, no
 * DOM and no render-core, and its geometry must be reproducible against a HASHED measurement
 * profile (`FONT_TABLE_MEASURE_PROFILE_ID` / `_VERSION` above). Real HarfBuzz shaping over real
 * font bytes is a genuine measurement; it is simply a different authority from the canvas's, which
 * is why the profile identity travels with the result.
 *
 * The pipeline creates a context per paragraph and per flushed line, and preparing an 862 KB face
 * each time costs ~12× the measurement — so the prepared face comes from the module-scope cache
 * above, not from anything this factory owns.
 */
export function createFontTableMeasureContextFactory(
  faces: readonly MeasurableFontFace[],
): () => TextMeasureContext {
  return () => {
    let current = '';
    let parsed: ParsedFont | null = null;
    return {
      get font(): string {
        return current;
      },
      set font(value: string) {
        current = value;
        parsed = parseFontShorthand(value);
      },
      measureText(text: string): { readonly width: number } {
        if (parsed === null) throw new MissingFontFaceError(current, 400, false);
        // Resolve BEFORE the empty-string shortcut so an unusable face fails on every string.
        const entry = resolveFace(faces, parsed.family, parsed.weight, parsed.italic);
        return { width: shapeAdvancePx(entry, parsed.weight, parsed.sizePx, text) };
      },
    };
  };
}

// ---------------------------------------------------------------------------
// createFontTableTextLayoutMetricsProvider — a ready-made TextLayoutMetricsProvider
// built on the same font-table machinery above, so an explicit
// GeometryProjectionEnvironment can supply its required `textLayoutMetrics`
// field beside `createMeasureContext` in one line.
// ---------------------------------------------------------------------------

/** One paragraph's fields this interim measurement reads out of the wire document. */
export interface DecodedTextSpan {
  readonly fontId: number;
  readonly text: string;
  readonly fontSize: number;
  readonly letterSpacing: number;
  readonly letterSpacingUnit: 'px' | 'percent';
  readonly lineHeight: number;
  readonly lineHeightUnit: 'auto' | 'px' | 'percent';
}

export interface DecodedTextParagraph {
  readonly paragraphSpacing: number;
  readonly spans: readonly DecodedTextSpan[];
}

/** Build `value → name` from one of the generated `{ name: value }` wire enum maps. */
function reverseEnumNames<Name extends string>(
  forward: Readonly<Record<Name, number>>,
): readonly Name[] {
  const names: Name[] = [];
  for (const name of Object.keys(forward) as Name[]) {
    names[forward[name]] = name;
  }
  return names;
}

const LINE_HEIGHT_UNIT_NAMES = reverseEnumNames(LINE_HEIGHT_UNITS);
const LETTER_SPACING_UNIT_NAMES = reverseEnumNames(LETTER_SPACING_UNITS);

/**
 * The read side of `encodeText` (`render-core/delta/encodeSections.ts`), narrowly scoped to the
 * fields this interim measurement needs — `fontWeight`/`fontStyle`/`fontId` resolve through this
 * provider's OWN `internFont` table instead (see below), so they are not re-derived here. Mirrors
 * the encoder's own two-pass layout: paragraph/span headers are fixed-size and contiguous,
 * followed by ONE trailing UTF-8 blob the spans slice into in write order.
 *
 * Exported test-only (matches `preparedFaceCount` above): the two-pass header/blob-offset
 * accumulation below only matters once a document has more than one paragraph or more than one
 * span, and `measureText`'s derived width cannot distinguish "decoded correctly" from "decoded
 * garbled text that happens to shape to a similar width" — so this is asserted directly against
 * decoded span text in tests rather than only observed through downstream numbers.
 */
export function decodeFlatTextDocument(bytes: Uint8Array): readonly DecodedTextParagraph[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const paragraphCount = view.getUint16(TEXT_CONTAINER_OFFSETS.paragraphCount, true);
  const decoder = new TextDecoder();

  // First pass: walk the fixed-size paragraph/span headers to find where the trailing blob starts.
  let headerCursor = TEXT_CONTAINER_HEADER_SIZE;
  const spanCounts: number[] = [];
  const paragraphSpacings: number[] = [];
  for (let p = 0; p < paragraphCount; p += 1) {
    const spanCount = view.getUint16(headerCursor + TEXT_PARAGRAPH_OFFSETS.spanCount, true);
    spanCounts.push(spanCount);
    paragraphSpacings.push(
      view.getFloat32(headerCursor + TEXT_PARAGRAPH_OFFSETS.paragraphSpacing, true),
    );
    headerCursor += TEXT_PARAGRAPH_HEADER_SIZE + spanCount * TEXT_SPAN_RECORD_SIZE;
  }

  // Second pass: read each span record plus its slice of the trailing blob.
  let blobOffset = headerCursor;
  let cursor = TEXT_CONTAINER_HEADER_SIZE;
  const paragraphs: DecodedTextParagraph[] = [];
  for (let p = 0; p < paragraphCount; p += 1) {
    let spanOffset = cursor + TEXT_PARAGRAPH_HEADER_SIZE;
    const spans: DecodedTextSpan[] = [];
    for (let s = 0; s < spanCounts[p]!; s += 1) {
      const byteLen = view.getUint32(spanOffset + TEXT_SPAN_OFFSETS.byteLen, true);
      spans.push({
        fontId: view.getUint32(spanOffset + TEXT_SPAN_OFFSETS.fontId, true),
        fontSize: view.getFloat32(spanOffset + TEXT_SPAN_OFFSETS.fontSize, true),
        letterSpacing: view.getFloat32(spanOffset + TEXT_SPAN_OFFSETS.letterSpacing, true),
        letterSpacingUnit:
          LETTER_SPACING_UNIT_NAMES[
            view.getUint8(spanOffset + TEXT_SPAN_OFFSETS.letterSpacingUnit)
          ]!,
        lineHeight: view.getFloat32(spanOffset + TEXT_SPAN_OFFSETS.lineHeight, true),
        lineHeightUnit:
          LINE_HEIGHT_UNIT_NAMES[view.getUint8(spanOffset + TEXT_SPAN_OFFSETS.lineHeightUnit)]!,
        text: decoder.decode(bytes.subarray(blobOffset, blobOffset + byteLen)),
      });
      blobOffset += byteLen;
      spanOffset += TEXT_SPAN_RECORD_SIZE;
    }
    paragraphs.push({ paragraphSpacing: paragraphSpacings[p]!, spans });
    cursor = spanOffset;
  }
  return paragraphs;
}

function resolveLineHeightPx(
  fontSize: number,
  value: number,
  unit: 'auto' | 'px' | 'percent',
): number {
  if (unit === 'px') return value;
  if (unit === 'percent') return (value / 100) * fontSize;
  return fontSize * APPROXIMATE_LINE_HEIGHT_RATIO;
}

/**
 * A ready-made, HarfBuzz-backed {@link TextLayoutMetricsProvider} built on this module's font-table
 * shaping — so an explicit `GeometryProjectionEnvironment` can supply its required
 * `textLayoutMetrics` field in one line, the same way {@link createFontTableMeasureContextFactory}
 * supplies `createMeasureContext`.
 *
 * @internal
 * TODO(CRY-165): delete once Task 3's synchronous render-core measurement is wired in as the
 * canonical `TextLayoutMetricsProvider` (see the text-auto-box-metrics spec's "Required module
 * design" / architecture gate). This is an INTERIM stand-in, not the canonical measurement — it
 * exists only so `GeometryProjectionEnvironment.textLayoutMetrics` is satisfiable with real
 * shaping (not a fabricated number) before that measurement exists. Concretely, it does NOT:
 * - soft-wrap — every `autoResize` mode and `boxWidth` constraint is currently IGNORED, so all
 *   four modes return the same unwrapped intrinsic size for the same document;
 * - derive `inkBounds` from real rasterization — always `null` (a well-defined "no ink measured",
 *   never an invented box; callers fall back to the logical box per the seam's contract);
 * - resolve a line's baseline from real font ascent/descent — it reuses the same fixed
 *   `APPROXIMATE_BASELINE_RATIO` the existing (also-interim) TypeScript layout pipeline uses.
 * Do not add a third caller of this function without first checking whether Task 3/4 have already
 * landed the canonical provider it is meant to be replaced by.
 */
export function createFontTableTextLayoutMetricsProvider(
  faces: readonly MeasurableFontFace[],
): TextLayoutMetricsProvider {
  const facesById: { readonly entry: PreparedFace; readonly weight: number }[] = [];
  const idByKey = new Map<string, number>();

  function internFont(family: string, weight: number, italic: boolean): number {
    const key = `${family.toLowerCase()} ${weight} ${italic}`;
    const existing = idByKey.get(key);
    if (existing !== undefined) return existing;
    const entry = resolveFace(faces, family, weight, italic);
    const id = facesById.length;
    facesById.push({ entry, weight });
    idByKey.set(key, id);
    return id;
  }

  function facePlusWeightForSpan(span: DecodedTextSpan): { entry: PreparedFace; weight: number } {
    const interned = facesById[span.fontId];
    if (interned === undefined) {
      throw new Error(
        `text-metrics: request references font id ${span.fontId}, which this provider never ` +
          'interned. Build the request with this provider\'s own `internFont`.',
      );
    }
    return interned;
  }

  function measureParagraph(
    paragraph: DecodedTextParagraph,
  ): { readonly width: number; readonly blockSize: number } {
    let width = 0;
    let blockSize = 0;
    // Every paragraph here is one unwrapped line (see the `@internal` note above), so letter-spacing
    // gaps are counted PER LINE, not per span: `sawText` credits the boundary gap between the
    // previous non-empty span and this one to THIS span's rate, so two runs "AB" + "CD" on one line
    // count 3 gaps (A-B, B-C, C-D), not 2 (dropping the run boundary would undercount every
    // multi-run line by one gap per boundary). Two divergences from the canonical
    // typographic-boundary rule remain, both simplifications rather than fabrications: gaps are
    // counted per CODEPOINT, not per grapheme cluster (a combining mark or surrogate pair over-counts
    // by one), and a boundary gap always uses the FOLLOWING span's rate rather than a spec-defined
    // rule for which of two differing rates governs a run boundary.
    let sawText = false;
    for (const span of paragraph.spans) {
      if (span.text.length === 0) continue;
      const { entry, weight } = facePlusWeightForSpan(span);
      const advance = shapeAdvancePx(entry, weight, span.fontSize, span.text);
      const codepoints = [...span.text].length;
      const gaps = Math.max(0, codepoints - 1) + (sawText ? 1 : 0);
      const spacingPx =
        span.letterSpacingUnit === 'percent'
          ? (span.letterSpacing / 100) * span.fontSize
          : span.letterSpacing;
      width += advance + gaps * spacingPx;
      sawText = true;
      blockSize = Math.max(
        blockSize,
        resolveLineHeightPx(span.fontSize, span.lineHeight, span.lineHeightUnit),
      );
    }
    if (!sawText) {
      // A paragraph with no text is still a LINE, and its height is the one its
      // style implies. Mirrors render-core's `build_paragraph`, which seeds the
      // `ParagraphStyle` default from the paragraph's FIRST span for exactly
      // this case — `flattenTextDoc` synthesizes that span, so there always is
      // one, and a blank line between two paragraphs keeps its real height.
      const first = paragraph.spans[0];
      if (first) {
        blockSize = resolveLineHeightPx(
          first.fontSize,
          first.lineHeight,
          first.lineHeightUnit,
        );
      }
    }
    return { width, blockSize };
  }

  return {
    internFont,
    measureText(request: TextLayoutMetricsRequest): TextLayoutMetrics {
      // No empty-document special case: an empty paragraph arrives carrying the
      // zero-length run `flattenTextDoc` synthesizes, so `measureParagraph`
      // sizes it from that run's own style like every other line.
      const paragraphs = decodeFlatTextDocument(request.document);
      let width = 0;
      let height = 0;
      let firstBlockSize: number | null = null;
      paragraphs.forEach((paragraph, index) => {
        const measured = measureParagraph(paragraph);
        width = Math.max(width, measured.width);
        if (index > 0) height += paragraph.paragraphSpacing;
        height += measured.blockSize;
        if (firstBlockSize === null && measured.blockSize > 0) {
          firstBlockSize = measured.blockSize;
        }
      });

      return {
        revision: request.revision,
        logicalSize: { width, height },
        firstLine:
          firstBlockSize === null
            ? null
            : { blockSize: firstBlockSize, baselineFromTop: firstBlockSize * APPROXIMATE_BASELINE_RATIO },
        inkBounds: null,
      };
    },
  };
}
