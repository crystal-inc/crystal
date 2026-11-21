/**
 * scanDocFonts — walks a scene for every (family, weight, italic) tuple
 * actually used by text nodes, deduplicated.
 *
 * Drives the document pre-scan that fans out parallel font fetches at
 * workspace-open time, before the engine starts rendering text. Mirrors
 * how mature design tools warm fonts on document load — every family the
 * doc references is queued at boot, not on first render of the run that
 * uses it.
 *
 * The walker reads the PM JSON (the same shape the layout pipeline consumes)
 * rather than the live `Y.XmlFragment` directly — fewer Yjs API surface
 * area to bind to, and it stays consistent with the layout pipeline's
 * view of the doc structure.
 *
 * Default-mark handling: marks ABSENT on a text run produce the engine
 * schema defaults (`DEFAULT_FONT_FAMILY` / `DEFAULT_FONT_WEIGHT` /
 * `DEFAULT_ITALIC` from `fontDefaults.ts` — the same constants the schema
 * declares its marks with). Without this, a freshly-created text node would
 * scan as zero fonts and the loader would never warm Inter (it's bundled,
 * but the scanner still needs to report the tuple so it's tracked in load
 * telemetry / pickers).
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
import { fontTupleKey } from './fontTupleKey';
import type { TextDocJson } from './textDocFragment';

export interface UsedFont {
  family: string;
  weight: number;
  italic: boolean;
}

export interface UsedFontUsage extends UsedFont {
  codepoints: readonly number[];
}

interface MutableFontUsage extends UsedFont {
  codepoints: Set<number>;
}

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
 * Walk every text node's PM doc and return the deduplicated set of
 * (family, weight, italic) tuples that appear on its runs.
 *
 * Order is non-deterministic by construction (Map iteration order is
 * insertion-order, but caller iteration order over `getAllNodes()` already
 * isn't stable). Callers that need a stable iteration order should sort
 * the returned array themselves.
 */
export function scanDocFonts(scene: SceneLike): UsedFont[] {
  return usedFonts(scanFontUsage(scene));
}

/** Font tuples used by one text node, without constructing a scene adapter. */
export function scanTextNodeFonts(node: BaseNode): UsedFont[] {
  return usedFonts(scanFontUsageNodes([node]));
}

/** Font tuples used by one text body its caller already read as PM-JSON. */
export function scanTextDocFonts(json: TextDocJson): UsedFont[] {
  const used = new Map<string, MutableFontUsage>();
  walkTextDoc(json as PMBlock, used);
  return usedFonts([...used.values()]);
}

/** Font tuples plus codepoints used by one text node. */
export function scanTextNodeFontUsages(node: BaseNode): UsedFontUsage[] {
  return fontUsages(scanFontUsageNodes([node]));
}

function usedFonts(usages: readonly MutableFontUsage[]): UsedFont[] {
  return usages.map(({ family, weight, italic }) => ({
    family,
    weight,
    italic,
  }));
}

/** Font tuples plus the unique codepoints each tuple must render. */
export function scanDocFontUsages(scene: SceneLike): UsedFontUsage[] {
  return fontUsages(scanFontUsage(scene));
}

/** Font tuples plus codepoints used by these nodes — a changed subset of a document. */
export function scanNodesFontUsages(
  nodes: Iterable<BaseNode>,
): UsedFontUsage[] {
  return fontUsages(scanFontUsageNodes(nodes));
}

function fontUsages(usages: readonly MutableFontUsage[]): UsedFontUsage[] {
  return usages.map(({ family, weight, italic, codepoints }) => ({
    family,
    weight,
    italic,
    codepoints: [...codepoints],
  }));
}

function scanFontUsage(scene: SceneLike): MutableFontUsage[] {
  return scanFontUsageNodes(scene.getAllNodes().values());
}

function scanFontUsageNodes(nodes: Iterable<BaseNode>): MutableFontUsage[] {
  const used = new Map<string, MutableFontUsage>();
  for (const node of nodes) {
    if (!hasComponent(node, 'text')) continue;
    const fragment = node.components.text.doc;
    if (!(fragment instanceof Y.XmlFragment)) continue;
    let json: PMBlock;
    try {
      json = yXmlFragmentToProsemirrorJSON(fragment) as PMBlock;
    } catch (err) {
      // Malformed PM doc — skip silently. The text node will surface its
      // own failure on render; the scan must not block bootstrap.
      console.warn(
        `[scanDocFonts] failed to parse PM doc for node ${node.id}`,
        err,
      );
      continue;
    }
    walkTextDoc(json, used);
  }
  return Array.from(used.values());
}

function walkTextDoc(json: PMBlock, used: Map<string, MutableFontUsage>): void {
  walk(json, DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT, DEFAULT_ITALIC, used);
}

function walk(
  block: PMBlock,
  inheritedFamily: string,
  inheritedWeight: number,
  inheritedItalic: boolean,
  out: Map<string, MutableFontUsage>,
): void {
  if (block.type === 'text') {
    // PM marks override the inherited values for THIS leaf (marks-absent runs
    // keep the inherited value) — shared resolution, see resolveLeafFontTuple.
    const { family, weight, italic } = resolveLeafFontTuple(
      block.marks,
      inheritedFamily,
      inheritedWeight,
      inheritedItalic,
    );
    const key = fontTupleKey(family, weight, italic);
    let usage = out.get(key);
    if (!usage) {
      usage = { family, weight, italic, codepoints: new Set<number>() };
      out.set(key, usage);
    }
    for (const character of block.text ?? '') {
      const codepoint = character.codePointAt(0);
      if (codepoint !== undefined) usage.codepoints.add(codepoint);
    }
    return;
  }
  // Block-level nodes — PM marks at the block level aren't a thing in
  // our schema (typography is run-level), but propagate inherited values
  // into every child so any default-mark-less runs are still counted.
  for (const child of block.content ?? []) {
    walk(child, inheritedFamily, inheritedWeight, inheritedItalic, out);
  }
}
