import * as hb from 'harfbuzzjs';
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
 * Shape `text` at `sizePx` against `entry`, applying its `wght` variation axis when the face
 * carries one. Returns the total shaped advance in px for
 * {@link createFontTableMeasureContextFactory}.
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
