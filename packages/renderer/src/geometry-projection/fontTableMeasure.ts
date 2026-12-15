import * as hb from 'harfbuzzjs';
import { createCacheScope } from '@repo/shared';
import {
  GeometryResourcePendingError,
  type TextMeasureContext,
} from './environment';

/** Identity of this measurement profile, for the projection environment hash. */
export const FONT_TABLE_MEASURE_PROFILE_ID = 'harfbuzz-font-table' as const;
export const FONT_TABLE_MEASURE_PROFILE_VERSION = '3' as const;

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
export class MissingFontFaceError extends GeometryResourcePendingError {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;

  constructor(family: string, weight: number, italic: boolean) {
    super(
      `font:${family}:${weight}:${italic ? 'italic' : 'normal'}`,
      `no supplied font face for ${family} ${weight}${italic ? ' italic' : ''}`,
    );
    this.name = 'MissingFontFaceError';
    this.family = family;
    this.weight = weight;
    this.italic = italic;
  }
}

/**
 * The face resolved, but its bytes are not a font HarfBuzz can measure.
 *
 * HarfBuzz does not fail on garbage. It falls back to a nominal advance and returns a plausible
 * number. The sentinel bytes this codebase used to ship (`[70,48,4,0]`) measure within 3% of real
 * Inter that way, while carrying no `head` table and zero mapped codepoints.
 */
export class UnusableFontFaceError extends GeometryResourcePendingError {
  readonly family: string;

  constructor(family: string) {
    super(
      `font:${family}:unusable`,
      `font face for ${family} is not a usable font`,
    );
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
 * Not a general CSS parser. It reads exactly what this codebase writes, and refuses anything else
 * rather than inventing a default.
 */
function parseFontShorthand(value: string): ParsedFont | null {
  const match =
    /^(?:(italic|normal)\s+)?(\d{2,4})\s+(\d+(?:\.\d+)?)px\s+(.+)$/u.exec(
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
    if (
      Math.abs(face.weight - request.weight) <
      Math.abs(best.weight - request.weight)
    ) {
      best = face;
    }
  }
  return best;
}

interface PreparedFace {
  readonly face: hb.Face;
  readonly upem: number;
  readonly hasWeightAxis: boolean;
  readonly hasOpticalSizeAxis: boolean;
  readonly ascent: number;
  readonly descent: number;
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
  let hasOpticalSizeAxis = false;
  try {
    const axes = face.getAxisInfos();
    hasWeightAxis = Object.hasOwn(axes, 'wght');
    hasOpticalSizeAxis = Object.hasOwn(axes, 'opsz');
  } catch {
    hasWeightAxis = false;
    hasOpticalSizeAxis = false;
  }
  const verticalMetrics = readHheaMetrics(entry.bytes);
  if (verticalMetrics === null) throw new UnusableFontFaceError(entry.family);
  return {
    face,
    upem: face.upem,
    hasWeightAxis,
    hasOpticalSizeAxis,
    ascent: verticalMetrics.ascent,
    descent: verticalMetrics.descent,
  };
}

function readHheaMetrics(
  bytes: Uint8Array,
): { readonly ascent: number; readonly descent: number } | null {
  if (bytes.byteLength < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tableCount = view.getUint16(4, false);
  for (let index = 0; index < tableCount; index++) {
    const recordOffset = 12 + index * 16;
    if (recordOffset + 16 > bytes.byteLength) return null;
    const tag = String.fromCharCode(
      view.getUint8(recordOffset),
      view.getUint8(recordOffset + 1),
      view.getUint8(recordOffset + 2),
      view.getUint8(recordOffset + 3),
    );
    if (tag !== 'hhea') continue;
    const tableOffset = view.getUint32(recordOffset + 8, false);
    if (tableOffset + 10 > bytes.byteLength) return null;
    const ascent = view.getInt16(tableOffset + 4, false);
    const descent = Math.abs(view.getInt16(tableOffset + 6, false));
    return ascent > 0 && descent >= 0 ? { ascent, descent } : null;
  }
  return null;
}

/**
 * Process-wide, keyed by content hash. A factory closure would not do: the projection environment
 * is rebuilt per request, so a closure-scoped cache prepares every face again on every request and
 * the WASM heap it allocates is never reclaimed; harfbuzzjs exposes no `destroy()` and its
 * `FinalizationRegistry` does not fire in practice.
 */
// Candidate imports rebuild their projection environment per request, so this
// cache is process-owned. Keep that reuse while bounding distinct font bodies:
// an unlimited content-hash map retained every imported font for the process.
const MAX_PREPARED_FACES = 200;
const preparedFaceCacheScope = createCacheScope();
const preparedByCacheKey = preparedFaceCacheScope.boundedMap<
  string,
  PreparedFace
>(MAX_PREPARED_FACES);

/** Test-only. The cache regression cannot be observed through measured widths. */
export function preparedFaceCount(): number {
  return preparedByCacheKey.size;
}

/**
 * Resolve `(family, weight, italic)` to a prepared face from `faces`, going through the
 * module-scope prepared-face cache used by {@link createFontTableMeasureContextFactory}.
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
 * render-core's `OPTICAL_SIZE_STEP` (`text/fonts.rs`): the `opsz` coordinate is the font size
 * rounded to a quarter unit, which bounds the instances render-core's font collection keeps.
 * HarfBuzz then pins it to the face's own axis range, as Skia does per face.
 */
const OPTICAL_SIZE_STEP = 0.25;

function quantizedOpticalSize(sizePx: number): number {
  return Math.round(sizePx / OPTICAL_SIZE_STEP) * OPTICAL_SIZE_STEP;
}

/**
 * Shape `text` at `sizePx` against `entry`, applying its `wght` variation axis when the face
 * carries one, and its `opsz` axis at the font size (automatic optical sizing, as browsers and
 * render-core's `span_to_text_style` apply it; HarfBuzz pins the value to the face's axis range).
 * Returns the total shaped advance in px for {@link createFontTableMeasureContextFactory}.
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
  const variations: hb.Variation[] = [];
  if (entry.hasWeightAxis) variations.push(new hb.Variation('wght', weight));
  if (entry.hasOpticalSizeAxis)
    variations.push(new hb.Variation('opsz', quantizedOpticalSize(sizePx)));
  if (variations.length > 0) font.setVariations(variations);
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  let advance = 0;
  for (const position of buffer.getGlyphPositions())
    advance += position.xAdvance;
  return (advance / entry.upem) * sizePx;
}

/**
 * Build the measure context for the offline candidate scorer's in-thread
 * position pipeline. Its HarfBuzz/font-table profile is hashed with the result;
 * canonical canvas sizing uses `TextLayoutMetricsProvider` separately.
 *
 * The pipeline creates a context per paragraph and per flushed line, and preparing an 862 KB face
 * each time costs ~12× the measurement, so the prepared face comes from the module-scope cache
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
      measureText(text: string): {
        readonly width: number;
        readonly fontBoundingBoxAscent?: number;
        readonly fontBoundingBoxDescent?: number;
      } {
        if (parsed === null)
          throw new MissingFontFaceError(current, 400, false);
        // Resolve BEFORE the empty-string shortcut so an unusable face fails on every string.
        const entry = resolveFace(
          faces,
          parsed.family,
          parsed.weight,
          parsed.italic,
        );
        const scale = parsed.sizePx / entry.upem;
        return {
          width: shapeAdvancePx(entry, parsed.weight, parsed.sizePx, text),
          fontBoundingBoxAscent: entry.ascent * scale,
          fontBoundingBoxDescent: entry.descent * scale,
        };
      },
    };
  };
}
