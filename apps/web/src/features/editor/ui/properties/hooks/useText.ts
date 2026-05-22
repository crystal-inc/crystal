import { useMemo } from 'react';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import {
  textSchema,
  type LineHeightValue,
  type LetterSpacingValue,
  type BaseNode,
  type ListKind,
} from '@repo/engine/nodes';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { reduceToMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import {
  useTextEditScope,
  modeForNode,
  type NodeReadMode,
  type TextEditScope,
} from '@/features/editor/core/text/editScope';
import type { Node as PMNode } from 'prosemirror-model';

export type TextFieldValue<T> = WithMixed<T>;

type AutoResize = 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
type VerticalAlign = 'top' | 'middle' | 'bottom';
type HAlign = 'left' | 'center' | 'right';
type LeadingTrim = 'none' | 'cap-height';
type TextTruncation = 'none' | 'ending';
type ListStyle = ListKind;

export interface TextHookResult {
  exists: boolean;
  // Container-level fields — `WithMixed` because they may differ across selected text nodes.
  // (Within a single node they're stored once on the TextComponent, never within-node MIXED.)
  autoResize: TextFieldValue<AutoResize>;
  verticalAlign: TextFieldValue<VerticalAlign>;
  maxLines: TextFieldValue<number | null>;
  leadingTrim: TextFieldValue<LeadingTrim>;
  textTruncation: TextFieldValue<TextTruncation>;
  listStyle: TextFieldValue<ListStyle>;
  // Paragraph-level attrs — MIXED if values differ across paragraphs (within a node) OR across nodes.
  textAlign: TextFieldValue<HAlign>;
  paragraphSpacing: TextFieldValue<number>;
  // Run-level marks — MIXED if values differ across inline runs (within a node) OR across nodes.
  fontSize: TextFieldValue<number>;
  fontFamily: TextFieldValue<string>;
  fontWeight: TextFieldValue<number>;
  color: TextFieldValue<string>;
  lineHeight: TextFieldValue<LineHeightValue>;
  letterSpacing: TextFieldValue<LetterSpacingValue>;
  textDecoration: TextFieldValue<string>;
  textCase: TextFieldValue<string>;
}

const DEFAULT_LINE_HEIGHT: LineHeightValue = { unit: 'auto' };
const DEFAULT_LETTER_SPACING: LetterSpacingValue = { unit: 'px', value: 0 };

const eqLineHeight = (a: LineHeightValue, b: LineHeightValue): boolean =>
  a.unit === b.unit && (a.unit === 'auto' || a.value === (b as { value: number }).value);

const eqLetterSpacing = (a: LetterSpacingValue, b: LetterSpacingValue): boolean =>
  a.unit === b.unit && a.value === b.value;

function markValue<T>(values: Record<string, unknown>, key: string, fallback: T): T {
  return values[key] !== undefined ? (values[key] as T) : fallback;
}

function visitRun(node: PMNode, visit: (markValues: Record<string, unknown>) => void): void {
  if (node.type !== textSchema.nodes.text) return;
  const markValues: Record<string, unknown> = {};
  node.marks.forEach((mark) => {
    markValues[mark.type.name] = mark.attrs.value;
  });
  visit(markValues);
}

function walkRuns(
  doc: PMNode,
  mode: NodeReadMode,
  visit: (markValues: Record<string, unknown>) => void,
): void {
  if (mode.kind === 'range') {
    doc.nodesBetween(mode.from, mode.to, (node) => {
      visitRun(node, visit);
    });
    return;
  }
  if (mode.kind === 'cursor') {
    // Single position: read marks via PM's `$pos.marks()`. This handles the
    // "caret between two bold characters" case — the cursor is not inside any
    // text node range, but PM resolves marks from the surrounding context.
    // `storedMarks` (the toggle-but-haven't-typed-yet state) is not tracked
    // here; the panel reflects what's currently around the cursor, not what
    // the next-typed character would inherit.
    const marks = resolveMarksAt(doc, mode.pos);
    if (marks === null) return;
    const markValues: Record<string, unknown> = {};
    marks.forEach((mark) => {
      markValues[mark.type.name] = mark.attrs.value;
    });
    visit(markValues);
    return;
  }
  doc.descendants((node) => visitRun(node, visit));
}

/**
 * Resolve PM marks at a position with bounds-safe fallback. The cursor
 * position lives in the editing store and is updated on every PM
 * `dispatchTransaction` — but the PM doc we walk here is freshly built from
 * the Yjs fragment on each render, so there's a sub-frame window where the
 * stored cursor could lag the fragment. We clamp to the doc's bounds rather
 * than letting `resolve()` throw.
 */
function resolveMarksAt(doc: PMNode, pos: number): readonly import('prosemirror-model').Mark[] | null {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  try {
    return doc.resolve(clamped).marks();
  } catch {
    return null;
  }
}

function visitParagraph(node: PMNode, visit: (attrs: Record<string, unknown>) => void): boolean {
  if (node.type !== textSchema.nodes.paragraph) return true;
  visit(node.attrs as Record<string, unknown>);
  return false; // don't descend into paragraph children
}

function walkParagraphs(
  doc: PMNode,
  mode: NodeReadMode,
  visit: (attrs: Record<string, unknown>) => void,
): void {
  if (mode.kind === 'range') {
    doc.nodesBetween(mode.from, mode.to, (node) => visitParagraph(node, visit));
    return;
  }
  if (mode.kind === 'cursor') {
    const paragraph = resolveParagraphAt(doc, mode.pos);
    if (paragraph) visit(paragraph.attrs as Record<string, unknown>);
    return;
  }
  doc.descendants((node) => visitParagraph(node, visit));
}

/**
 * Walks up the resolved position's ancestor chain to find the enclosing
 * paragraph. Returns `null` when the cursor doesn't sit inside one (e.g.
 * malformed doc); paragraph-attr reads then silently skip.
 */
function resolveParagraphAt(doc: PMNode, pos: number): PMNode | null {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  let $pos;
  try {
    $pos = doc.resolve(clamped);
  } catch {
    return null;
  }
  for (let d = $pos.depth; d >= 0; d--) {
    const node = $pos.node(d);
    if (node.type === textSchema.nodes.paragraph) return node;
  }
  return null;
}

/**
 * Per-node within-doc reduction. Walks the text node's PM doc, collects
 * per-run / per-paragraph values, reduces each field to `T | MIXED`. Container
 * fields (`autoResize`, …) come straight from the component — no within-node
 * MIXED is possible for those, but we wrap them in the shared `WithMixed<T>`
 * union so the cross-node reducer composes uniformly.
 *
 * Three read modes, mirroring how a designer expects the panel to behave when
 * editing a single node:
 *  - `range`: a non-empty PM selection — the walk is restricted to that slice
 *    via `nodesBetween`. Selecting a uniformly-bold word reports `fontWeight=700`
 *    even if the rest of the doc is different.
 *  - `cursor`: a collapsed cursor — marks come from `$pos.marks()` (so a caret
 *    between two bold characters reports bold) and paragraph attrs come from
 *    the paragraph containing the cursor.
 *  - `whole`: no editing context for this node — walk every run / paragraph.
 *
 * Returns `null` if the node has no text component; the caller filters those
 * out before the cross-node reduce.
 */
function readTextNode(node: BaseNode, mode: NodeReadMode): TextHookResult | null {
  const textComp = node.components.text;
  if (!textComp) return null;

  const autoResize = textComp.autoResize ?? 'auto-width';
  const verticalAlign = textComp.verticalAlign ?? 'top';
  const maxLines = textComp.maxLines ?? null;
  const leadingTrim = textComp.leadingTrim ?? 'none';
  const textTruncation = textComp.textTruncation ?? 'none';

  // Defaults returned when the fragment is malformed — same shape so the
  // cross-node reducer never branches on "errored vs. ok" entries.
  const defaults: TextHookResult = {
    exists: true,
    autoResize, verticalAlign, maxLines, leadingTrim, textTruncation,
    listStyle: 'none',
    textAlign: 'left', paragraphSpacing: 0,
    fontSize: 16, fontFamily: 'Inter', fontWeight: 400,
    color: '#000000',
    lineHeight: DEFAULT_LINE_HEIGHT,
    letterSpacing: DEFAULT_LETTER_SPACING,
    textDecoration: 'none', textCase: 'none',
  };

  let pmDoc: PMNode;
  try {
    const json = yXmlFragmentToProsemirrorJSON(textComp.doc);
    pmDoc = textSchema.nodeFromJSON(json);
  } catch {
    return defaults;
  }

  const textAligns: HAlign[] = [];
  const paragraphSpacings: number[] = [];
  walkParagraphs(pmDoc, mode, (attrs) => {
    if (attrs.textAlign) textAligns.push(attrs.textAlign as HAlign);
    if (typeof attrs.paragraphSpacing === 'number') paragraphSpacings.push(attrs.paragraphSpacing);
  });

  // List-style: for each visited paragraph, check whether its enclosing
  // `list_item`'s parent is a list node — paragraphs outside a list yield
  // `'none'`. The grandparent climb is done via `doc.resolve(pos)` so it works
  // for all three modes uniformly.
  const listStyles: ListStyle[] = [];
  const pushListAt = (pos: number) => {
    let $pos;
    try { $pos = pmDoc.resolve(pos); } catch { listStyles.push('none'); return; }
    if ($pos.depth >= 2 && $pos.node($pos.depth - 1).type === textSchema.nodes.list_item) {
      const listNode = $pos.node($pos.depth - 2);
      if (listNode.type === textSchema.nodes.bullet_list) listStyles.push('bullet');
      else if (listNode.type === textSchema.nodes.ordered_list) listStyles.push('ordered');
      else listStyles.push('none');
    } else {
      listStyles.push('none');
    }
  };
  if (mode.kind === 'range') {
    pmDoc.nodesBetween(mode.from, mode.to, (node, pos) => {
      if (node.type === textSchema.nodes.paragraph) { pushListAt(pos + 1); return false; }
    });
  } else if (mode.kind === 'cursor') {
    // For the cursor mode we use the cursor itself as the resolve target —
    // its ancestry already encodes the paragraph + list_item + list chain.
    pushListAt(Math.max(0, Math.min(mode.pos, pmDoc.content.size)));
  } else {
    pmDoc.descendants((node, pos) => {
      if (node.type === textSchema.nodes.paragraph) { pushListAt(pos + 1); return false; }
    });
  }

  const fontSizes: number[] = [];
  const fontFamilies: string[] = [];
  const fontWeights: number[] = [];
  const colors: string[] = [];
  const lineHeights: LineHeightValue[] = [];
  const letterSpacings: LetterSpacingValue[] = [];
  const textDecorations: string[] = [];
  const textCases: string[] = [];

  walkRuns(pmDoc, mode, (markValues) => {
    fontSizes.push(markValue(markValues, 'fontSize', 16));
    fontFamilies.push(markValue(markValues, 'fontFamily', 'Inter'));
    fontWeights.push(markValue(markValues, 'fontWeight', 400));
    colors.push(markValue(markValues, 'color', '#000000'));
    lineHeights.push(markValue<LineHeightValue>(markValues, 'lineHeight', DEFAULT_LINE_HEIGHT));
    letterSpacings.push(markValue<LetterSpacingValue>(markValues, 'letterSpacing', DEFAULT_LETTER_SPACING));
    textDecorations.push(markValue(markValues, 'textDecoration', 'none'));
    textCases.push(markValue(markValues, 'textCase', 'none'));
  });

  return {
    exists: true,
    autoResize,
    verticalAlign,
    maxLines,
    leadingTrim,
    textTruncation,
    listStyle: reduceToMixed(listStyles, 'none'),
    textAlign: reduceToMixed(textAligns, 'left'),
    paragraphSpacing: reduceToMixed(paragraphSpacings, 0),
    fontSize: reduceToMixed(fontSizes, 16),
    fontFamily: reduceToMixed(fontFamilies, 'Inter'),
    fontWeight: reduceToMixed(fontWeights, 400),
    color: reduceToMixed(colors, '#000000'),
    lineHeight: reduceToMixed(lineHeights, DEFAULT_LINE_HEIGHT, eqLineHeight),
    letterSpacing: reduceToMixed(letterSpacings, DEFAULT_LETTER_SPACING, eqLetterSpacing),
    textDecoration: reduceToMixed(textDecorations, 'none'),
    textCase: reduceToMixed(textCases, 'none'),
  };
}

/**
 * Two-level MIXED reduction for the Text property panel:
 *  1. For each selected text node, walk its PM doc and reduce per-run /
 *     per-paragraph values → `WithMixed<T>` per field. When the user is
 *     actively editing this node with a non-empty PM selection, the walk is
 *     restricted to that selection's range — the panel reflects what the
 *     user has selected — standard design-tool behavior.
 *  2. Reduce those per-node `WithMixed<T>` values across the selection → final
 *     `WithMixed<T>`. Step 2 short-circuits to `MIXED` whenever step 1
 *     produced `MIXED` for any node, so within-node MIXED naturally
 *     propagates across the selection without special-casing.
 *
 * Both steps go through the same `reduceToMixed` primitive — a single source
 * of truth for "common-or-MIXED" semantics.
 *
 * Returns `null` when no selected node has a text component. The hook
 * subscribes per-node via `useSceneNodes`, so panel re-renders are scoped to
 * actual mutations on the selected nodes; subscription to `useEditingStore`
 * picks up PM caret/selection moves so the panel re-derives on each.
 */
export function useText(ids: readonly string[]): TextHookResult | null {
  const nodes = useSceneNodes(ids);
  const scope = useTextEditScope(ids);

  // useMemo wants stable primitive deps; the scope object is recreated on
  // every render. Flatten to primitives so the memo only re-runs when the
  // semantic inputs actually change.
  const scopeKind = scope.kind;
  const scopeNodeId = scope.kind === 'whole' ? null : scope.nodeId;
  const scopeFrom = scope.kind === 'range' ? scope.from : null;
  const scopeTo = scope.kind === 'range' ? scope.to : null;
  const scopePos = scope.kind === 'cursor' ? scope.pos : null;

  return useMemo(() => {
    // Rebuild a stable scope from the captured primitives so the body never
    // closes over the outer `scope` identity.
    const stableScope: TextEditScope =
      scopeKind === 'whole'
        ? { kind: 'whole' }
        : scopeKind === 'range'
        ? { kind: 'range', nodeId: scopeNodeId!, from: scopeFrom!, to: scopeTo! }
        : { kind: 'cursor', nodeId: scopeNodeId!, pos: scopePos! };

    const perNode: TextHookResult[] = [];
    for (const node of nodes) {
      const mode = modeForNode(stableScope, node.id);
      const fields = readTextNode(node, mode);
      if (fields) perNode.push(fields);
    }
    if (perNode.length === 0) return null;
    if (perNode.length === 1) return perNode[0];

    const pick = <K extends keyof TextHookResult>(key: K) => perNode.map((p) => p[key]);

    return {
      exists: true,
      autoResize: reduceToMixed(pick('autoResize'), 'auto-width'),
      verticalAlign: reduceToMixed(pick('verticalAlign'), 'top'),
      maxLines: reduceToMixed(pick('maxLines'), null),
      leadingTrim: reduceToMixed(pick('leadingTrim'), 'none'),
      textTruncation: reduceToMixed(pick('textTruncation'), 'none'),
      listStyle: reduceToMixed(pick('listStyle'), 'none'),
      textAlign: reduceToMixed(pick('textAlign'), 'left'),
      paragraphSpacing: reduceToMixed(pick('paragraphSpacing'), 0),
      fontSize: reduceToMixed(pick('fontSize'), 16),
      fontFamily: reduceToMixed(pick('fontFamily'), 'Inter'),
      fontWeight: reduceToMixed(pick('fontWeight'), 400),
      color: reduceToMixed(pick('color'), '#000000'),
      lineHeight: reduceToMixed(pick('lineHeight'), DEFAULT_LINE_HEIGHT, eqLineHeight),
      letterSpacing: reduceToMixed(pick('letterSpacing'), DEFAULT_LETTER_SPACING, eqLetterSpacing),
      textDecoration: reduceToMixed(pick('textDecoration'), 'none'),
      textCase: reduceToMixed(pick('textCase'), 'none'),
    };
  }, [nodes, scopeKind, scopeNodeId, scopeFrom, scopeTo, scopePos]);
}

