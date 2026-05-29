/**
 * scanDocCodepoints — per-(family, weight, italic) Unicode-codepoint
 * scanner. The dynamic-SDF prewarm path uses this to know which glyphs to
 * bake when a newly-loaded font binary lands: only the codepoints the doc
 * actually uses get rasterized, never the full glyph table (CJK fonts can
 * have 20k+ glyphs — baking them all on every font load is wasteful and
 * stalls first-text rendering).
 *
 * Mirrors the walker structure of `scanDocFonts.ts` (same PM JSON, same
 * default-mark handling) and returns a `Map<tupleKey, Set<number>>` where
 * `tupleKey = fontTupleKey(family, weight, italic)`. Composing the two —
 * `scanDocFonts` for the families to warm, `scanDocCodepoints` for the
 * glyph subset to bake — keeps each scanner single-purpose and avoids
 * forcing every consumer to opt into per-glyph extraction.
 *
 * Codepoint extraction uses `String.prototype[Symbol.iterator]` (which
 * yields codepoints, NOT UTF-16 code units) so astral characters like
 * emoji round-trip as a single codepoint instead of leaking the high
 * surrogate as a separate entry.
 */
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { hasComponent } from '../guards';
import type { BaseNode } from '../types';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT, DEFAULT_ITALIC } from './fontDefaults';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
}

type PMBlock = {
  type: string;
  content?: PMBlock[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

/**
 * Stable map-key for the `(family, weight, italic)` tuple. Exported so
 * callers can look up a specific font's codepoint set without having to
 * reimplement the key format.
 */
export function fontTupleKey(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

/**
 * Inverse of {@link fontTupleKey}: parse a `family|weight|italic` key back into
 * its parts. Returns `null` for a malformed key (any segment missing) so
 * callers skip or pass through rather than crash. Co-located with the builder
 * so the key format has exactly one definition (the readers — resolveRenderFonts,
 * subsetLoadObserver — used to re-derive the `'|'` split by hand).
 */
export function parseFontTupleKey(
  key: string,
): { family: string; weight: number; italic: boolean } | null {
  const parts = key.split('|');
  const family = parts[0];
  const weightStr = parts[1];
  const italicStr = parts[2];
  if (!family || !weightStr || !italicStr) return null;
  return { family, weight: parseInt(weightStr, 10), italic: italicStr === 'italic' };
}

/**
 * Walk every text node's PM doc and return a map of
 * `tupleKey → Set<codepoint>`. Iteration order of the returned map is
 * non-deterministic (insertion order, which mirrors `getAllNodes()` order
 * — itself unstable).
 */
export function scanDocCodepoints(scene: SceneLike): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const node of scene.getAllNodes().values()) {
    if (!hasComponent(node, 'text')) continue;
    const fragment = node.components.text.doc;
    if (!(fragment instanceof Y.XmlFragment)) continue;
    let json: PMBlock;
    try {
      json = yXmlFragmentToProsemirrorJSON(fragment) as PMBlock;
    } catch (err) {
      // Malformed PM doc — skip silently. The text node will surface its
      // own failure on render; the scan must not block bootstrap.
      console.warn(`[scanDocCodepoints] failed to parse PM doc for node ${node.id}`, err);
      continue;
    }
    walk(json, DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT, DEFAULT_ITALIC, out);
  }
  return out;
}

function walk(
  block: PMBlock,
  inheritedFamily: string,
  inheritedWeight: number,
  inheritedItalic: boolean,
  out: Map<string, Set<number>>,
): void {
  if (block.type === 'text') {
    // PM marks override inherited values for THIS leaf. Marks absent on
    // the run leave the inherited value alone — same shape as the layout
    // pipeline + scanDocFonts.
    let family = inheritedFamily;
    let weight = inheritedWeight;
    let italic = inheritedItalic;
    for (const mark of block.marks ?? []) {
      const value = mark.attrs?.value;
      if (mark.type === 'fontFamily' && typeof value === 'string' && value.length > 0) {
        family = value;
      } else if (mark.type === 'fontWeight' && typeof value === 'number') {
        weight = value;
      } else if (mark.type === 'fontStyle' && typeof value === 'string') {
        italic = value === 'italic';
      }
    }
    const text = block.text;
    if (text === undefined || text.length === 0) return;
    const key = fontTupleKey(family, weight, italic);
    let set = out.get(key);
    if (!set) {
      set = new Set<number>();
      out.set(key, set);
    }
    // The string iterator yields codepoints, not UTF-16 code units — so
    // `'\u{1F600}'` produces one value (0x1F600), not two (0xD83D, 0xDE00).
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined) set.add(cp);
    }
    return;
  }
  for (const child of block.content ?? []) {
    walk(child, inheritedFamily, inheritedWeight, inheritedItalic, out);
  }
}
