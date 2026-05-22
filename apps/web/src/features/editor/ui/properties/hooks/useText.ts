import { useMemo } from 'react';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import {
  textSchema,
  type LineHeightValue,
  type LetterSpacingValue,
  type BaseNode,
} from '@repo/engine/nodes';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { reduceToMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { Node as PMNode } from 'prosemirror-model';

interface PMRange { from: number; to: number }

export type TextFieldValue<T> = WithMixed<T>;

type AutoResize = 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
type VerticalAlign = 'top' | 'middle' | 'bottom';
type HAlign = 'left' | 'center' | 'right';
type LeadingTrim = 'none' | 'cap-height';
type TextTruncation = 'none' | 'ending';
type ListStyle = 'none' | 'bullet' | 'ordered';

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
  range: PMRange | undefined,
  visit: (markValues: Record<string, unknown>) => void,
): void {
  if (range) {
    doc.nodesBetween(range.from, range.to, (node) => {
      visitRun(node, visit);
    });
    return;
  }
  doc.descendants((node) => visitRun(node, visit));
}

function visitParagraph(node: PMNode, visit: (attrs: Record<string, unknown>) => void): boolean {
  if (node.type !== textSchema.nodes.paragraph) return true;
  visit(node.attrs as Record<string, unknown>);
  return false; // don't descend into paragraph children
}

function walkParagraphs(
  doc: PMNode,
  range: PMRange | undefined,
  visit: (attrs: Record<string, unknown>) => void,
): void {
  if (range) {
    doc.nodesBetween(range.from, range.to, (node) => visitParagraph(node, visit));
    return;
  }
  doc.descendants((node) => visitParagraph(node, visit));
}

/**
 * Per-node within-doc reduction. Walks the text node's PM doc, collects
 * per-run / per-paragraph values, reduces each field to `T | MIXED`. Container
 * fields (`autoResize`, …) come straight from the component — no within-node
 * MIXED is possible for those, but we wrap them in the shared `WithMixed<T>`
 * union so the cross-node reducer composes uniformly.
 *
 * When `range` is provided, the walk is restricted to runs/paragraphs whose
 * positions overlap that range (PM `doc.nodesBetween`). Used when the user
 * is actively editing this node with a non-empty PM selection — the panel
 * then reflects the selected slice, not the whole doc. Standard design-tool
 * convention: selecting a uniformly-bold word shows fontWeight=700, not
 * MIXED, even if the rest of the doc has a different weight.
 *
 * Returns `null` if the node has no text component; the caller filters those
 * out before the cross-node reduce.
 */
function readTextNode(node: BaseNode, range?: PMRange): TextHookResult | null {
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
  walkParagraphs(pmDoc, range, (attrs) => {
    if (attrs.textAlign) textAligns.push(attrs.textAlign as HAlign);
    if (typeof attrs.paragraphSpacing === 'number') paragraphSpacings.push(attrs.paragraphSpacing);
  });

  // List-style: walk paragraphs and resolve each one's grandparent (which is
  // the list type when the paragraph sits inside a list_item) — paragraphs
  // outside a list yield 'none'. nodesBetween gives us the pos, so we can
  // climb the tree via doc.resolve.
  const listStyles: ListStyle[] = [];
  const visitForList = (pos: number) => {
    const $pos = pmDoc.resolve(pos);
    // Parent is list_item when in a list, else paragraph's direct parent (doc).
    if ($pos.depth >= 2 && $pos.node($pos.depth - 1).type === textSchema.nodes.list_item) {
      const listNode = $pos.node($pos.depth - 2);
      if (listNode.type === textSchema.nodes.bullet_list) listStyles.push('bullet');
      else if (listNode.type === textSchema.nodes.ordered_list) listStyles.push('ordered');
      else listStyles.push('none');
    } else {
      listStyles.push('none');
    }
  };
  if (range) {
    pmDoc.nodesBetween(range.from, range.to, (node, pos) => {
      if (node.type === textSchema.nodes.paragraph) { visitForList(pos + 1); return false; }
    });
  } else {
    pmDoc.descendants((node, pos) => {
      if (node.type === textSchema.nodes.paragraph) { visitForList(pos + 1); return false; }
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

  walkRuns(pmDoc, range, (markValues) => {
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
  const editingNodeId = useEditingStore((s) => s.nodeId);
  const selectionStart = useEditingStore((s) => s.selectionStart);
  const selectionEnd = useEditingStore((s) => s.selectionEnd);

  return useMemo(() => {
    const editingRange: PMRange | null =
      editingNodeId !== null &&
      selectionStart !== null &&
      selectionEnd !== null &&
      selectionStart !== selectionEnd
        ? { from: Math.min(selectionStart, selectionEnd), to: Math.max(selectionStart, selectionEnd) }
        : null;

    const perNode: TextHookResult[] = [];
    for (const node of nodes) {
      const range = editingRange !== null && node.id === editingNodeId ? editingRange : undefined;
      const fields = readTextNode(node, range);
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
  }, [nodes, editingNodeId, selectionStart, selectionEnd]);
}

