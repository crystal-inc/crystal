/**
 * scanTextStyles — walks a scene for per-run typography samples
 * (family, weight, size, color, charCount) from every text node.
 *
 * Mirrors `scanDocFonts.ts`: same `SceneLike` shape, same
 * `yXmlFragmentToProsemirrorJSON` walk, same `resolveLeafFontTuple` reuse
 * for the (family, weight) tuple. Unlike `scanDocFonts` it does NOT
 * deduplicate — each run is emitted as its own sample so downstream
 * consumers (AI style reuse) can weight by `charCount`.
 *
 * Default-mark handling: marks ABSENT on a text run produce the engine
 * schema defaults (`DEFAULT_FONT_FAMILY` / `DEFAULT_FONT_WEIGHT` /
 * `DEFAULT_ITALIC`) plus `size 16` and `color null`.
 */
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { hasComponent } from '../guards';
import type { BaseNode } from '../types';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_ITALIC,
  resolveLeafFontTuple,
} from './fontDefaults';

/** Default text size when a run carries no fontSize mark (matches renderer default). */
const DEFAULT_FONT_SIZE = 16;

export interface TextStyleSample {
  family: string;
  weight: number;
  size: number;
  color: string | null; // uppercase hex, or null when the run has no color mark
  charCount: number;
  /** Enclosing paragraph's horizontal alignment ('left' default). */
  textAlign: string;
}

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
}

type PMMark = { type: string; attrs?: Record<string, unknown> };
type PMBlock = {
  type: string;
  content?: PMBlock[];
  text?: string;
  marks?: PMMark[];
  attrs?: Record<string, unknown>;
};

/** Paragraph default alignment when the node carries no explicit textAlign attr. */
const DEFAULT_TEXT_ALIGN = 'left';

/** Walk every text node's PM doc → per-run (family, weight, size, color, charCount). */
export function scanTextStyles(scene: SceneLike): TextStyleSample[] {
  const out: TextStyleSample[] = [];
  for (const node of scene.getAllNodes().values()) {
    if (!hasComponent(node, 'text')) continue;
    const fragment = node.components.text.doc;
    if (!(fragment instanceof Y.XmlFragment)) continue;
    let json: PMBlock;
    try {
      json = yXmlFragmentToProsemirrorJSON(fragment) as PMBlock;
    } catch (err) {
      // Malformed PM doc — skip silently. The text node will surface its
      // own failure on render; the scan must not block its caller.
      console.warn(`[scanTextStyles] failed to parse PM doc for node ${node.id}`, err);
      continue;
    }
    walk(json, DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT, DEFAULT_ITALIC, DEFAULT_FONT_SIZE, null, DEFAULT_TEXT_ALIGN, out);
  }
  return out;
}

function walk(
  block: PMBlock,
  family: string,
  weight: number,
  italic: boolean,
  size: number,
  color: string | null,
  textAlign: string,
  out: TextStyleSample[],
): void {
  if (block.type === 'text') {
    const tuple = resolveLeafFontTuple(block.marks, family, weight, italic);
    let s = size;
    let c = color;
    for (const m of block.marks ?? []) {
      const v = m.attrs?.value;
      if (m.type === 'fontSize' && typeof v === 'number') s = v;
      else if (m.type === 'color' && typeof v === 'string' && v.length > 0) c = v.toUpperCase();
    }
    out.push({
      family: tuple.family,
      weight: tuple.weight,
      size: s,
      color: c,
      charCount: block.text?.length ?? 0,
      textAlign,
    });
    return;
  }
  // A paragraph block carries the enclosing alignment its inline runs inherit.
  const align =
    block.type === 'paragraph' && typeof block.attrs?.textAlign === 'string'
      ? block.attrs.textAlign
      : textAlign;
  for (const child of block.content ?? []) walk(child, family, weight, italic, size, color, align, out);
}
