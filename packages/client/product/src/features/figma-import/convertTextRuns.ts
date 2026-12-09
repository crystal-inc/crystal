import type { TextDocParagraph, TextDocRun } from '@repo/engine/nodes';
import type {
  FigmaNodeChange as NodeChange,
  FigmaTextStyleOverride,
  FigmaPaint,
} from './parseFigFile';
import type { PushWarning } from './importWarnings';
import {
  buildRunMarks,
  paragraphAttrsFor,
  splitTextIntoLineSegments,
  type RunMark,
  type TextStyleSource,
} from './convertText';

/**
 * The text fields a `styleOverrideTable` entry can carry that we overlay onto
 * the base style to produce a run-specific source. An override is SPARSE — only
 * the fields it sets differ from the base; every unset field falls back to the
 * node's base value. Keep this in lockstep with `TextStyleSource`.
 */
const RUN_STYLE_FIELDS = [
  'fontSize',
  'fontName',
  'lineHeight',
  'letterSpacing',
  'textDecoration',
  'textCase',
  'fillPaints',
  'textDecorationStyle',
  'textDecorationOffset',
  'textDecorationThickness',
  'textDecorationColor',
  'textDecorationSkipInk',
  'hyperlink',
] as const;

/**
 * Resolve a run's style: the node's base style with the sparse override's set
 * fields laid over it (base ⊕ override). An override field that's `undefined`
 * leaves the base value in place.
 */
function mergeRunStyle(
  base: NodeChange,
  override: FigmaTextStyleOverride,
): TextStyleSource {
  const merged: Record<string, unknown> = {};
  // `override` carries an index signature (`[key: string]: unknown`), so its
  // fields read as `unknown` directly; `base` reads through the `TextStyleSource`
  // view (a narrowing cast — every field it shares matches by type), covering the
  // decoration sub-fields base doesn't declare.
  const baseStyle = base as TextStyleSource;
  for (const field of RUN_STYLE_FIELDS) {
    const ov = override[field];
    merged[field] = ov !== undefined ? ov : baseStyle[field];
  }
  return merged as TextStyleSource;
}

/**
 * Group a `.fig` text node's characters into per-run styled paragraphs.
 *
 * Figma stores text as flat `characters` + a parallel `characterStyleIDs` array
 * (one styleID per UTF-16 code unit, `0` = the node's base style) + a sparse
 * `styleOverrideTable` keyed by styleID. This walks each hard-break line,
 * grouping consecutive code units with the SAME styleID into a run and
 * resolving that run's marks from base ⊕ its override — so a `.fig` text node
 * with mixed inline styles imports as one PM run per contiguous style span
 * instead of one uniform mark set on every character.
 *
 * Backward-compatible: a node with no per-run data (no `characterStyleIDs` /
 * `styleOverrideTable`) collapses to one run per non-empty line carrying the
 * node's base marks — byte-identical to the pre-mixed-run output.
 *
 * Never-silent (routes through the lossy-report `push`):
 *  - `characterStyleIDs.length !== characters.length` → fall back to base-only
 *    runs + a `mixed-text` warning (a corrupt array can't be trusted).
 *  - a per-run `fontVariations` (variable-font axes) crystal doesn't model → warn.
 *  - a substituted font on any run → surfaced once per family by `buildRunMarks`.
 */
export function buildStyledParagraphs(
  node: NodeChange,
  push?: PushWarning,
  resolveImage?: (paint: FigmaPaint) => string | null,
): TextDocParagraph[] {
  const attrs = paragraphAttrsFor(node);
  const characters = node.textData?.characters ?? '';
  const styleIDs = node.textData?.characterStyleIDs;
  const overrideTable = node.textData?.styleOverrideTable;
  const segments = splitTextIntoLineSegments(characters);

  // Shared across every run so a family is reported at most once per node.
  const seenFontSubs = new Set<string>();
  const baseMarks = buildRunMarks(node, { push, seenFontSubs });

  const asPlainParagraphs = (): TextDocParagraph[] =>
    segments.map((seg) => ({
      attrs,
      runs: seg.text.length > 0 ? [{ text: seg.text, marks: baseMarks }] : [],
    }));

  // No per-run style data → the flat single-style path.
  if (
    !styleIDs ||
    styleIDs.length === 0 ||
    !overrideTable ||
    overrideTable.length === 0
  ) {
    return asPlainParagraphs();
  }

  // Length guard: a mismatched styleID array can't be aligned to characters, so
  // per-run styling is untrustworthy — fall back to base-only + warn.
  if (styleIDs.length !== characters.length) {
    push?.(
      'Mixed text',
      `per-run style-id array length (${styleIDs.length}) doesn't match character count (${characters.length}) — per-run styles dropped`,
    );
    return asPlainParagraphs();
  }

  // Never-silent: variable-font axis overrides per run aren't modeled (glyph
  // marks carry weight/style, not arbitrary axes).
  if (
    overrideTable.some(
      (o) => Array.isArray(o.fontVariations) && o.fontVariations.length > 0,
    )
  ) {
    push?.(
      'Mixed text',
      'per-run font variations (variable-font axes) are not preserved',
    );
  }

  const overrideByStyleID = new Map<number, FigmaTextStyleOverride>();
  for (const ov of overrideTable) {
    if (typeof ov.styleID === 'number') overrideByStyleID.set(ov.styleID, ov);
  }

  // Cache resolved marks per styleID — the same span style recurs across runs.
  const marksByStyleID = new Map<number, RunMark[]>();
  const resolveMarks = (styleID: number): RunMark[] => {
    const cached = marksByStyleID.get(styleID);
    if (cached) return cached;
    const override = styleID === 0 ? undefined : overrideByStyleID.get(styleID);
    // A non-zero style id with no entry in the override table is dangling — the
    // run silently falls back to the base style. Surface it (once per id, since
    // the result is cached below), matching the length-mismatch guard above.
    if (styleID !== 0 && !override) {
      push?.(
        'Mixed text',
        `a text run references style id ${styleID} with no entry in the style table — its base style was used`,
      );
    }
    const marks = override
      ? buildRunMarks(mergeRunStyle(node, override), {
          push,
          seenFontSubs,
          includeFills: override.fillPaints !== undefined,
          resolveImage,
        })
      : baseMarks;
    marksByStyleID.set(styleID, marks);
    return marks;
  };

  return segments.map((seg): TextDocParagraph => {
    if (seg.text.length === 0) return { attrs, runs: [] };

    const runs: TextDocRun[] = [];
    let runStart = 0;
    let curStyle = styleIDs[seg.start] ?? 0;
    for (let i = 1; i <= seg.text.length; i++) {
      const atEnd = i === seg.text.length;
      // Group consecutive-equal styleIDs into one run; a surrogate pair's two
      // code units share a styleID in practice, so slicing by code-unit index
      // keeps the pair intact.
      const style = atEnd ? curStyle : (styleIDs[seg.start + i] ?? 0);
      if (atEnd || style !== curStyle) {
        runs.push({
          text: seg.text.slice(runStart, i),
          marks: resolveMarks(curStyle),
        });
        runStart = i;
        curStyle = style;
      }
    }
    return { attrs, runs };
  });
}
