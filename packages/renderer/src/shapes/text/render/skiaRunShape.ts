/**
 * Single-run text shaper using CanvasKit's ParagraphBuilder.
 *
 * The engine-side `layoutTextDoc` is the authority for line/run geometry
 * (wrapping, alignment, truncation, list prefixes, paragraph attrs). Skia is
 * used only as a glyph-resolver + per-glyph advance source:
 *
 *  - Walk each `LayoutRun` in the laid-out result.
 *  - Re-shape that run's `text` through a single-line ParagraphBuilder
 *    (effectively infinite width, no wrap).
 *  - Extract `glyphIds[]` + `advancesX[]` + `advancesY[]` from the resulting
 *    shaped run(s) and concatenate them.
 *
 * The cumulative `inlineSize` from these advances may diverge from
 * `LayoutRun.inlineSize` (different measurement backend) — but only by
 * sub-millipixel amounts at typical sizes. Position is computed from
 * `LayoutRun.inlineSize` at line-emit time; the per-glyph advances are only
 * used to step the cursor within a run.
 */
import type {
  FontWeight,
  FontWeightEnumValues,
  Paragraph,
  ParagraphBuilder,
} from 'canvaskit-wasm';
import { loadCanvasKit } from '../canvaskit/loader';
import {
  getAllRegistered,
  onFontRegistryCleared,
  waitForFirstFont,
  type RegisteredFont,
} from '../canvaskit/fontRegistry';
import type { LayoutRun } from '../types';

export interface ShapedRun {
  glyphIds: readonly number[];
  advancesX: readonly number[];
  advancesY: readonly number[];
}

/**
 * Optional override: shape against a SPECIFIC registered typeface instead
 * of looking up the run's `fontFamily` in the global registry. Used by the
 * multi-subset codepoint segmenter — when the caller has already decided
 * which subset's typeface covers a particular text segment, passing the
 * typeface explicitly avoids re-running fallback logic and guarantees the
 * returned glyph IDs are scoped to that typeface (which lets the atlas
 * key by THIS typeface's hash, not the canonical slot's).
 *
 * `weight` + `italic` are REQUIRED with the override and are the values
 * the shaper feeds Skia via `TextStyle.fontStyle`. The caller's contract:
 * pass the EXACT same `(weight, italic)` pair you'll hand the rasterizer.
 * That keeps the shape pipeline (which produces glyph IDs + advances) in
 * lockstep with the raster pipeline (which produces atlas pixels) — any
 * synthetic transform Skia applies (synthetic bold on a non-bold static
 * face, synthetic italic on a non-italic face) runs identically on both
 * sides, so the cached glyph IDs/advances always match the rasterized
 * tile. The shape-side `run.fontWeight` / `run.fontStyle` are IGNORED in
 * favour of these effective values to prevent silent drift if a future
 * caller forgets to align them.
 */
export interface TypefaceOverride {
  /** Raw bytes — what `TypefaceFontProvider.registerFont` actually consumes. */
  buffer: ArrayBuffer;
  /** Family alias to register the typeface under (and pass to TextStyle's
   *  `fontFamilies`). When the caller picks an aliased name like
   *  `'Inter::latin-ext'`, Skia has no other typeface registered under that
   *  alias so this single binary is the only candidate. */
  alias: string;
  /** Effective CSS numeric weight (100–900). Must match the rasterizer's
   *  `wght` axis / weight argument for shape-raster lockstep. */
  weight: number;
  /** Effective italic flag. Must match the rasterizer's `italic` argument. */
  italic: boolean;
}

const LARGE_WIDTH = 1e7;

/**
 * Per-run shape memoization. Typing into a 1000-char paragraph spawns 50+
 * runs and only the cursor run actually changed — re-shaping the other 49
 * through CanvasKit every keystroke is pure waste. Keying on the run's
 * shape-relevant fields (text + font triple + size + letter-spacing) lets
 * the unchanged runs short-circuit straight to the cached result.
 *
 * Bounded LRU so worst-case memory doesn't grow unbounded across long
 * sessions: 5000 entries is roughly 5KB of keys + 5000 result objects
 * (~200KB) — acceptable for the typing-perf win. We re-insert on hit so
 * the Map's insertion order doubles as recency order.
 */
const SHAPE_CACHE_MAX = 5000;
const shapeCache = new Map<string, ShapedRun>();

function makeCacheKey(run: LayoutRun, override?: TypefaceOverride): string {
  // `alias` enters the key so the same (text, fontSize, …) shaped against
  // different subset typefaces (latin vs latin-ext) keys to distinct cache
  // entries — different typefaces have different glyph IDs and advances.
  // When override is set, the effective weight/italic (NOT the run's
  // requested ones) drive shaping → they're the cache discriminator too.
  const alias = override?.alias ?? run.fontFamily;
  const weight = override?.weight ?? run.fontWeight;
  const italic = override?.italic ?? (run.fontStyle === 'italic');
  return `${run.text}\u0000${alias}\u0000${weight}\u0000${italic ? 'italic' : 'normal'}\u0000${run.fontSize}\u0000${run.letterSpacing}`;
}

/**
 * Produces the Skia-provider alias for a registered font. Canonical entries
 * keep the bare family name; subset entries get a `${family}::${tag}` alias
 * so the shape pipeline can target a SPECIFIC typeface via `fontFamilies`
 * (without competing with other subsets that share the family).
 */
export function providerAliasFor(entry: RegisteredFont): string {
  return entry.subsetTag ? `${entry.family}::${entry.subsetTag}` : entry.family;
}

function getCachedShape(key: string): ShapedRun | null {
  const cached = shapeCache.get(key);
  if (!cached) return null;
  // LRU touch: re-insert at the end of the Map's insertion order.
  shapeCache.delete(key);
  shapeCache.set(key, cached);
  return cached;
}

function setCachedShape(key: string, shape: ShapedRun): void {
  if (shapeCache.size >= SHAPE_CACHE_MAX) {
    const oldest = shapeCache.keys().next().value as string | undefined;
    if (oldest !== undefined) shapeCache.delete(oldest);
  }
  shapeCache.set(key, shape);
}

/**
 * Drop every cached shape. Intended for font-registry teardown / hot reload —
 * a re-registered font binary can change glyph outlines (and thus advances),
 * so cached results from before the swap must be invalidated.
 */
export function clearShapeCache(): void {
  shapeCache.clear();
}

// Drop cached shapes when fonts are torn down — a re-registered font binary
// can change glyph outlines (and advances), so cached results from before the
// swap must be invalidated.
onFontRegistryCleared(clearShapeCache);

/**
 * Shape a single `LayoutRun.text` through CanvasKit and return per-glyph IDs
 * + advances. Empty text returns an empty result. The returned arrays share
 * the same length (one per glyph — may be fewer than `text.length` due to
 * ligatures / clustered marks).
 *
 * `override` lets the caller force shaping against a SPECIFIC subset
 * typeface — when set, the font provider registers ONLY that typeface
 * under the override's alias, and `fontFamilies` points at the alias.
 * Used by the multi-subset codepoint segmenter to guarantee Polish glyphs
 * shape against the latin-ext typeface (not the canonical latin face that
 * would return notdef glyphs).
 */
export async function shapeRunWithSkia(
  run: LayoutRun,
  override?: TypefaceOverride,
): Promise<ShapedRun> {
  if (!run.text) {
    return { glyphIds: [], advancesX: [], advancesY: [] };
  }

  const cacheKey = makeCacheKey(run, override);
  const cached = getCachedShape(cacheKey);
  if (cached) return cached;

  const ck = await loadCanvasKit();
  // Block until the host app has registered at least one font. Without this
  // gate, the first paragraph-shaping call after engine init may race the
  // app's bootstrap fetch and feed Skia an empty font provider — which
  // silently produces zero glyphs (the failure mode is invisible text).
  await waitForFirstFont();

  // Build a per-call font provider. When an override is set, register
  // ONLY that one typeface — Skia must then use it for everything (no
  // accidental fallback to a wrong-subset face). When no override, register
  // every entry from the global registry under its provider alias (subsets
  // get `Family::tag` aliases so the canonical family lookup stays clean).
  const fontProvider = ck.TypefaceFontProvider.Make();
  if (override) {
    fontProvider.registerFont(override.buffer, override.alias);
  } else {
    for (const entry of getAllRegistered()) {
      fontProvider.registerFont(entry.buffer, providerAliasFor(entry));
    }
  }

  const paragraphStyle = new ck.ParagraphStyle({
    textStyle: { color: ck.BLACK, fontSize: run.fontSize },
  });

  const builder: ParagraphBuilder = ck.ParagraphBuilder.MakeFromFontProvider(
    paragraphStyle,
    fontProvider,
  );

  let paragraph: Paragraph | null = null;
  try {
    // `new ck.TextStyle({...})` fills out all optional fields with sensible
    // defaults — required because the Embind wrapper complains about any
    // undefined float/enum field at the wire boundary. A raw object literal
    // throws `TypeError: Missing field: "<name>"` for the first missing one.
    //
    // When override is set, the effective weight/italic come from it — that
    // pair is what the caller will hand the rasterizer too, so Skia's shape
    // pipeline and the rasterizer apply the same VF axes / synthetic
    // transforms. Reading from `run` here would let weight/italic drift
    // silently the moment the caller's segment.entry resolves to a
    // different face than the run requested (CJK system fallback, CSS
    // Fonts L4 weight-walk fallback).
    const effectiveWeight = override?.weight ?? run.fontWeight;
    const effectiveItalic = override?.italic ?? (run.fontStyle === 'italic');
    const textStyle = new ck.TextStyle({
      color: ck.parseColorString(run.color || '#000000'),
      // Pick the override's alias when set; otherwise fall back to the
      // run's bare family (canonical entries are registered under the
      // bare family above).
      fontFamilies: [override?.alias ?? run.fontFamily],
      fontSize: run.fontSize,
      fontStyle: {
        weight: weightToSkia(ck.FontWeight, effectiveWeight),
        slant: effectiveItalic ? ck.FontSlant.Italic : ck.FontSlant.Upright,
      },
      letterSpacing: run.letterSpacing,
    });
    builder.pushStyle(textStyle);
    builder.addText(run.text);
    builder.pop();

    paragraph = builder.build();
    paragraph.layout(LARGE_WIDTH);

    const shaped = paragraph.getShapedLines();
    const glyphIds: number[] = [];
    const advancesX: number[] = [];
    const advancesY: number[] = [];

    for (const line of shaped) {
      for (const skRun of line.runs) {
        const glyphs = Array.from(skRun.glyphs);
        const positions = skRun.positions;
        for (let g = 0; g < glyphs.length; g++) {
          const x0 = positions[g * 2] ?? 0;
          const y0 = positions[g * 2 + 1] ?? 0;
          const x1 = positions[(g + 1) * 2] ?? x0;
          const y1 = positions[(g + 1) * 2 + 1] ?? y0;
          glyphIds.push(glyphs[g]!);
          advancesX.push(x1 - x0);
          advancesY.push(y1 - y0);
        }
      }
    }

    const result: ShapedRun = { glyphIds, advancesX, advancesY };
    setCachedShape(cacheKey, result);
    return result;
  } finally {
    paragraph?.delete?.();
    builder.delete?.();
    fontProvider.delete?.();
  }
}

/**
 * Numeric CSS weight (100..900) → Skia `FontWeight` enum slot. Same mapping
 * the paragraph builder uses.
 */
function weightToSkia(fw: FontWeightEnumValues, weight: number): FontWeight {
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
