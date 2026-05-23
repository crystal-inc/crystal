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
} from '../canvaskit/fontRegistry';
import type { LayoutRun } from '../types';

export interface ShapedRun {
  glyphIds: readonly number[];
  advancesX: readonly number[];
  advancesY: readonly number[];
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

function makeCacheKey(run: LayoutRun): string {
  return `${run.text}\u0000${run.fontFamily}\u0000${run.fontWeight}\u0000${run.fontStyle}\u0000${run.fontSize}\u0000${run.letterSpacing}`;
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
 */
export async function shapeRunWithSkia(run: LayoutRun): Promise<ShapedRun> {
  if (!run.text) {
    return { glyphIds: [], advancesX: [], advancesY: [] };
  }

  const cacheKey = makeCacheKey(run);
  const cached = getCachedShape(cacheKey);
  if (cached) return cached;

  const ck = await loadCanvasKit();
  // Block until the host app has registered at least one font. Without this
  // gate, the first paragraph-shaping call after engine init may race the
  // app's bootstrap fetch and feed Skia an empty font provider — which
  // silently produces zero glyphs (the failure mode is invisible text).
  await waitForFirstFont();

  // Build a per-call font provider sourced from the shared registry. Cheap
  // to create — empty TypefaceFontProvider + N registerFont calls. We do
  // NOT pre-cache the provider on the module: typefaces age out of the
  // registry on font-binary swap, and a stale provider would render with
  // an outdated outline.
  const fontProvider = ck.TypefaceFontProvider.Make();
  for (const entry of getAllRegistered()) {
    fontProvider.registerFont(entry.buffer, entry.family);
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
    const textStyle = new ck.TextStyle({
      color: ck.parseColorString(run.color || '#000000'),
      fontFamilies: [run.fontFamily],
      fontSize: run.fontSize,
      fontStyle: {
        weight: weightToSkia(ck.FontWeight, run.fontWeight),
        slant: run.fontStyle === 'italic' ? ck.FontSlant.Italic : ck.FontSlant.Upright,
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
