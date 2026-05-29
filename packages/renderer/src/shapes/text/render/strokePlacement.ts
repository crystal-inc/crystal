/**
 * Stroke-pipeline geometry + font lookups for TextShape.
 *
 * Pure functions: no TextShape instance state (the only caller-side dependency
 * — the transform box width — is threaded as a param). All three font lookups
 * share the v1 single-font-per-node assumption: they key off the LAYOUT's
 * first run via `resolveFirstRunStoreKey`. Multi-font stroke is a v2 follow-up
 * (one stroke graphics per font subset, then composed).
 */
import { lineStartX } from '../layout';
import { logicalToPhysical } from '../logicalToPhysical';
import type { LayoutResult } from '../types';
import type { StrokeRunPlacement } from '../msdf';
import { getActiveFontStore } from '../sdf/activeFontStore';
import type { SdfBitmapFontStore, SdfFontKey } from '../sdf/sdfBitmapFontStore';
import { getRegistered } from '../harfbuzzjs/fontRegistry';
import { forEachRunPlacement } from './runPlacement';
import { computeLineBaselineY } from './baselineAlignment';

/** Fallback units-per-em used when the store has no upem committed yet. */
const FALLBACK_UPEM = 2048;

/**
 * Flatten the layout into RunPlacements for stroke compositing.
 *
 * Each placement carries the run's pen origin: `baseX` is the leading
 * edge of the run on the inline axis (matches the fill path's
 * `runStartX`); `baseY` is the LINE BASELINE in node-local y-DOWN pixel
 * coords — HarfBuzz's path origin y=0 lands here. The negative-Y scale
 * in `buildStrokeGraphics` puts descenders BELOW this y.
 *
 * `baseY` MUST be computed the same way the FILL path computes its baseline
 * (`computeLineBaselineY`), not from `line.baseline`. `line.baseline` is the
 * layout's coarse `blockSize * 0.8` approximation, whereas the fill positions
 * each glyph at the EXACT font-metric baseline `lineTop + (lineHeight -
 * baseLineOffset) * scale`. The two agree only when a font's
 * base/lineHeight ratio happens to be ~0.8 (roughly true for Inter); for
 * script/display fonts with tall ascenders (Lobster, Pacifico) they diverge
 * by a couple of px, so the stroke outline would float above/below the
 * painted glyph. Sharing `computeLineBaselineY` pins the stroke to the same
 * baseline the fill uses (BUG C — "if the stroke is misplaced it's the
 * text/baseline's fault, not the stroke's"). `computeLineBaselineY` itself
 * falls back to the same `blockSize * 0.8` when the font isn't in PIXI's
 * cache yet — but strokes only render once glyph paths (hence the bake) are
 * available, so the exact-metric branch is what's live whenever a stroke paints.
 */
export function collectStrokeRunPlacements(
  layout: LayoutResult,
  boxWidth: number,
): StrokeRunPlacement[] {
  const out: StrokeRunPlacement[] = [];
  for (const line of layout.lines) {
    const lineRect = logicalToPhysical({
      inlineStart: lineStartX(line, boxWidth),
      blockStart: line.blockStart,
      inlineSize: line.inlineSize,
      blockSize: line.blockSize,
      writingMode: layout.writingMode,
      containerInlineSize: boxWidth,
    });
    const baseY = computeLineBaselineY(line, lineRect.y);
    // Same justify-slack distribution the fill path uses, so the stroke
    // glyphs land precisely under their painted fills.
    forEachRunPlacement(line, lineRect.x, (run, runStartX) => {
      out.push({ run, baseX: runStartX, baseY });
    });
  }
  return out;
}

/**
 * Look up the codepoint→path map for the first run's font.
 *
 * Reads through the module-level active SDF font store (wired by the prewarm
 * bootstrap). `buildDynamicBitmapFont` commits glyph paths alongside the atlas
 * via `store.setPaths`, available as soon as the bake completes. Returns null
 * when the layout has no runs, no font store is active, or the first run's
 * font isn't registered yet.
 */
export function lookupGlyphPaths(layout: LayoutResult): ReadonlyMap<number, string> | null {
  const resolved = resolveFirstRunStoreKey(layout);
  if (!resolved) return null;
  return resolved.store.getPaths(resolved.key);
}

/**
 * Font's units-per-em — drives the design-units → pixels scale in
 * `buildStrokeGraphics`. Falls back to 2048 (the most common modern TrueType
 * value — Inter, Roboto, Lobster, Bebas Neue all inherit 2048) when the store
 * has no upem yet, which happens during the first frames after a font
 * registers but before the bake has committed metrics. Wrong scale for ~one
 * frame in that window is acceptable; the next pass picks up the real value.
 */
export function lookupFontUpem(layout: LayoutResult): number {
  const resolved = resolveFirstRunStoreKey(layout);
  if (!resolved) return FALLBACK_UPEM;
  return resolved.store.getUpem(resolved.key) ?? FALLBACK_UPEM;
}

/**
 * Resolve the active font store + the `SdfFontKey` for the layout's first
 * run — the shared lookup chain behind `lookupGlyphPaths` and
 * `lookupFontUpem` (v1's single-font-per-node assumption: both stroke paths
 * key off the first run's font).
 *
 * Maps (family, weight, italic) → the registered font's hash via the same
 * harfbuzzjs registry the prewarm uses for its store keys. Both sides ALWAYS
 * route through the canonical entry (no subsetTag) — strokes only need the
 * full-coverage typeface; per-codepoint subset routing is a fill concern.
 *
 * Returns null when the layout has no runs (empty text node), no font store
 * is active (test wiring missing), or the first run's font isn't registered
 * yet (still loading / bake not landed).
 */
export function resolveFirstRunStoreKey(
  layout: LayoutResult,
): { store: SdfBitmapFontStore; key: SdfFontKey } | null {
  if (layout.lines.length === 0) return null;
  const firstRun = layout.lines[0]!.runs[0];
  if (!firstRun) return null;
  const store = getActiveFontStore();
  if (!store) return null;
  const italic = firstRun.fontStyle === 'italic';
  const registered = getRegistered(firstRun.fontFamily, firstRun.fontWeight, italic);
  if (!registered) return null;
  return {
    store,
    key: {
      family: firstRun.fontFamily,
      fontHash: registered.hash,
      weight: firstRun.fontWeight,
      italic,
      axesKey: '',
    },
  };
}
