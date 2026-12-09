/**
 * Helpers for the layout-snapshot golden corpus.
 *
 * Underscore-prefixed so vitest's test-discovery glob (`*.test.ts`) ignores
 * this file. Not a runnable spec — support code consumed by the matching
 * `layoutSnapshot.test.ts` and the one-off `_capture.ts` baseline generator.
 *
 * Each fixture is a JSON file with shape:
 *   { id, description, fragmentJson, options, baseline }
 *
 * `fragmentJson` is a ProseMirror-shaped JSON tree built from the text schema
 * exported by `@repo/engine/nodes`. `textSchema.nodeFromJSON` validates it
 * against the schema and `prosemirrorJSONToYXmlFragment` round-trips it into
 * a `Y.XmlFragment` — the exact same construction path the editor uses.
 */
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import type {
  LayoutOptions,
  LayoutResult,
} from '../../../src/shapes/text/types';

/**
 * Build a `Y.XmlFragment` from a PM-shaped JSON tree. Goes through
 * `textSchema.nodeFromJSON` so any mark or attr that doesn't exist in the
 * engine schema fails loudly at fixture-load time rather than silently
 * mis-rendering.
 */
export function buildFragmentFromJson(json: unknown): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const node = textSchema.nodeFromJSON(json);
  prosemirrorJSONToYXmlFragment(textSchema, node.toJSON(), fragment);
  return fragment;
}

/**
 * Reduce a `LayoutResult` to the cutover contract — the subset of fields
 * that the post-Task-9 implementation must match byte-for-byte.
 *
 * Numeric fields are rounded to 3 decimals to bake the ±0.5px tolerance
 * specced in the V6 lock into the snapshot itself. Anything sub-millipixel
 * is noise from the FP measurement path; we lock the visible truth.
 *
 * Fields intentionally elided from the snapshot:
 *   - `LayoutRun.glyphAdvances` — per-glyph FP arithmetic; not stable
 *     across measurement backends.
 *   - `LayoutRun.graphemeToCodeUnit` / `graphemeToSourceCodeUnit` —
 *     derived from the run's text + textCase; covered by `sourceText`
 *     equality.
 *   - `LayoutRun.hyperlink` — null in every fixture; restore if added.
 *   - `LayoutLine.baseline` — derived from blockSize * 0.8 in current
 *     impl; not part of the public contract.
 *   - `LayoutRun.textDecoration*` sub-marks — null when textDecoration is
 *     `'none' | 'underline' | 'strike' | 'underline-strike'` (no fixture
 *     uses sub-marks); a future fixture adding them must extend the
 *     reducer alongside the JSON change.
 */
export interface RunSnapshot {
  text: string;
  sourceText: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  fontStyle: string;
  color: string;
  letterSpacing: number;
  textDecoration: string;
  textCase: string;
  pmStart: number;
  pmEnd: number;
  inlineSize: number;
  blockSize: number;
  direction: string;
}

export interface LineSnapshot {
  blockStart: number;
  inlineSize: number;
  blockSize: number;
  pmStart: number;
  pmEnd: number;
  textAlign: string;
  paragraphIndex: number;
  isFirstLineOfParagraph: boolean;
  isLastLineOfParagraph: boolean;
  listPrefix: { glyph: string; indent: number } | null;
  paragraphIndent: number;
  listIndent: number;
  justifySlack: number;
  spacingAbove: number;
  isTruncated: boolean;
  direction: string;
  runs: RunSnapshot[];
}

export interface LayoutSnapshot {
  inlineSize: number;
  blockSize: number;
  truncated: boolean;
  writingMode: string;
  lines: LineSnapshot[];
}

/** Round to 3 decimals — bakes ±0.5px tolerance into the snapshot. */
function r(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function reduceToSnapshot(layout: LayoutResult): LayoutSnapshot {
  return {
    inlineSize: r(layout.inlineSize),
    blockSize: r(layout.blockSize),
    truncated: layout.truncated,
    writingMode: layout.writingMode,
    lines: layout.lines.map((line) => ({
      blockStart: r(line.blockStart),
      inlineSize: r(line.inlineSize),
      blockSize: r(line.blockSize),
      pmStart: line.pmStart,
      pmEnd: line.pmEnd,
      textAlign: line.textAlign,
      paragraphIndex: line.paragraphIndex,
      isFirstLineOfParagraph: line.isFirstLineOfParagraph,
      isLastLineOfParagraph: line.isLastLineOfParagraph,
      listPrefix: line.listPrefix
        ? { glyph: line.listPrefix.glyph, indent: r(line.listPrefix.indent) }
        : null,
      paragraphIndent: r(line.paragraphIndent),
      listIndent: r(line.listIndent),
      justifySlack: r(line.justifySlack),
      spacingAbove: r(line.spacingAbove),
      isTruncated: line.isTruncated,
      direction: line.direction,
      runs: line.runs.map((run) => ({
        text: run.text,
        sourceText: run.sourceText,
        fontSize: run.fontSize,
        fontFamily: run.fontFamily,
        fontWeight: run.fontWeight,
        fontStyle: run.fontStyle,
        color: run.color,
        letterSpacing: r(run.letterSpacing),
        textDecoration: run.textDecoration,
        textCase: run.textCase,
        pmStart: run.pmStart,
        pmEnd: run.pmEnd,
        inlineSize: r(run.inlineSize),
        blockSize: r(run.blockSize),
        direction: run.direction,
      })),
    })),
  };
}

export interface FixtureFile {
  id: string;
  description: string;
  fragmentJson: unknown;
  options: LayoutOptions;
  baseline: LayoutSnapshot;
}
