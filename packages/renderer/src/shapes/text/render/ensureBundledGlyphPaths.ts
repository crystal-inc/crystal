/**
 * On-demand glyph-outline extraction for BUNDLED fonts' strokes.
 *
 * Strokes never go through the SDF/BitmapText shader — PixiJS can't outline a
 * glyph in that pipeline — so they're drawn as a separate `PIXI.Graphics`
 * tessellated from each glyph's vector path (HarfBuzz `glyphToPath`). For
 * DYNAMIC fonts the worker extracts those paths alongside every SDF tile, so
 * the store's path map is already populated when a stroke paints.
 *
 * BUNDLED fonts (Inter) are different: their fill paints from a pre-baked
 * STATIC MSDF atlas that ships NO vector outlines, so the path map starts
 * empty and strokes would silently not render. This decouples outline
 * availability from the MSDF bake — paths come straight from the registered
 * HarfBuzz face, synchronously, for exactly the codepoints a stroked run
 * needs, the first time it strokes. The stroke stays 100% dynamic; only WHERE
 * the path comes from changes. Net effect vs before this landed: strokes now
 * also work on Inter Basic Latin, where the static atlas alone left them
 * blank.
 *
 * No-op for non-bundled fonts (their paths arrive with the worker bake), when
 * HarfBuzz isn't loaded yet, when no font store is active, or when every
 * needed codepoint is already extracted (cheap re-entry on each repaint).
 *
 * v1 single-font-per-node: keys off the layout's first run's font — the same
 * assumption `resolveFirstRunStoreKey` / `lookupGlyphPaths` make — but
 * extracts the outlines for every run's codepoints so a multi-run single-font
 * node strokes fully.
 */
import type * as hb from 'harfbuzzjs';
import type { LayoutResult } from '../types';
import { getActiveFontStore } from '../sdf/activeFontStore';
import { sdfFontKeyForHash } from '../sdf/sdfBitmapFontStore';
import { getRegistered, isBundledFont, type RegisteredFont } from '../harfbuzzjs/fontRegistry';
import { glyphIdCovers } from '../harfbuzzjs/coverageCheck';
import { getHarfBuzz } from '../harfbuzzjs/loader';

export function ensureBundledGlyphPaths(layout: LayoutResult): void {
  if (layout.lines.length === 0) return;
  const firstRun = layout.lines[0]!.runs[0];
  if (!firstRun) return;
  const italic = firstRun.fontStyle === 'italic';
  const family = firstRun.fontFamily;
  const weight = firstRun.fontWeight;
  // Only bundled fonts need this — dynamically-baked fonts already carry their
  // paths from the worker. Cheap registry lookup; bails immediately otherwise.
  if (!isBundledFont(family, weight, italic)) return;

  const store = getActiveFontStore();
  if (!store) return;
  const registered = getRegistered(family, weight, italic);
  if (!registered) return;

  const key = sdfFontKeyForHash(family, registered.hash, weight, italic);
  const existing = store.getPaths(key);

  // Codepoints used across the node (single font, possibly many runs) that
  // aren't already extracted.
  const needed = new Set<number>();
  for (const line of layout.lines) {
    for (const run of line.runs) {
      for (const ch of run.text) {
        const cp = ch.codePointAt(0);
        if (cp !== undefined && !existing?.has(cp)) needed.add(cp);
      }
    }
  }
  if (needed.size === 0) return;

  // Apply the slot's variation axes (e.g. wght=700 for the bold slot) so the
  // extracted outline matches the weight the static atlas baked the fill at —
  // otherwise a bold stroke would trace the wght=400 contour under a wght=700
  // fill. `nominalGlyph` is axis-independent (pure cmap), only `glyphToPath`
  // cares. Mutating the shared hb.Font is safe + correct: this slot's font
  // SHOULD be at this slot's weight, and each (weight, italic) slot owns its
  // own hb.Font instance.
  applySlotAxes(registered);

  const merged = new Map<number, string>(existing ?? []);
  let added = 0;
  for (const cp of needed) {
    const gid = registered.font.nominalGlyph(cp);
    // cmap miss / .notdef — codepoint the bundled face doesn't cover (e.g.
    // CJK, which the system-fallback chain fills). Nothing to stroke.
    if (!glyphIdCovers(gid)) continue;
    let path: string;
    try {
      path = registered.font.glyphToPath(gid);
    } catch {
      // Outline-less glyph (whitespace, combining mark with empty path) —
      // the stroke renderer skips empty paths anyway.
      continue;
    }
    if (path) {
      merged.set(cp, path);
      added++;
    }
  }
  if (added > 0) {
    // upem drives the design-units → px scale in buildStrokeGraphics. Inter is
    // 2048 (the strokePlacement fallback), but read it off the face so a
    // future bundled font with a different upem is correct.
    store.setPaths(key, merged, registered.face.upem || undefined);
  }
}

function applySlotAxes(registered: RegisteredFont): void {
  const axes = registered.defaultAxes;
  if (!axes) return;
  const entries = Object.entries(axes);
  if (entries.length === 0) return;
  const hbModule = getHarfBuzz();
  if (!hbModule) return;
  const font = registered.font as unknown as {
    setVariations?: (vars: hb.Variation[]) => void;
  };
  if (typeof font.setVariations !== 'function') return;
  const VariationCtor = (hbModule as unknown as { Variation?: typeof hb.Variation }).Variation;
  if (typeof VariationCtor !== 'function') return;
  font.setVariations(entries.map(([axis, value]) => new VariationCtor(axis, value)));
}
