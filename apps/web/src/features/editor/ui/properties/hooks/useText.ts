import { useMemo } from 'react';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import type { LineHeightValue, LetterSpacingValue } from '@repo/engine/nodes';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { MIXED, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { Node as PMNode } from 'prosemirror-model';

export type TextFieldValue<T> = WithMixed<T>;

export interface TextHookResult {
  exists: boolean;
  // Container-level fields (never MIXED — apply to the whole bounding box).
  // Mirrors the engine's TextComponent — Stage-3 UI will wire the new states.
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  verticalAlign: 'top' | 'middle' | 'bottom';
  maxLines: number | null;
  // Paragraph-level attrs (MIXED if they differ across paragraphs)
  textAlign: TextFieldValue<'left' | 'center' | 'right'>;
  paragraphSpacing: TextFieldValue<number>;
  // Run-level marks (MIXED if they differ across inline runs)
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

function markValue<T>(values: Record<string, unknown>, key: string, fallback: T): T {
  return values[key] !== undefined ? (values[key] as T) : fallback;
}

/**
 * Reduce per-run / per-paragraph collected values to either the common value
 * or `MIXED`. Differs from `commonOrMixed` (which reduces by id list across
 * selected nodes) — here we reduce across the runs/paragraphs of a single
 * text node, so the input is a flat array of already-read values.
 *
 * `eq` defaults to `Object.is`. Pass a structural predicate for tagged-union
 * values like `LineHeightValue` / `LetterSpacingValue`.
 */
function reduceToMixed<T>(
  values: readonly T[],
  fallback: T,
  eq: (a: T, b: T) => boolean = Object.is,
): TextFieldValue<T> {
  if (values.length === 0) return fallback;
  const first = values[0];
  for (let i = 1; i < values.length; i++) {
    if (!eq(first, values[i])) return MIXED;
  }
  return first;
}

const eqLineHeight = (a: LineHeightValue, b: LineHeightValue): boolean =>
  a.unit === b.unit && (a.unit === 'auto' || a.value === (b as { value: number }).value);

const eqLetterSpacing = (a: LetterSpacingValue, b: LetterSpacingValue): boolean =>
  a.unit === b.unit && a.value === b.value;

function walkRuns(
  doc: PMNode,
  visit: (markValues: Record<string, unknown>) => void,
): void {
  doc.descendants((node) => {
    if (node.type !== textSchema.nodes.text) return;
    const markValues: Record<string, unknown> = {};
    node.marks.forEach((mark) => {
      markValues[mark.type.name] = mark.attrs.value;
    });
    visit(markValues);
  });
}

function walkParagraphs(
  doc: PMNode,
  visit: (attrs: Record<string, unknown>) => void,
): void {
  doc.descendants((node) => {
    if (node.type !== textSchema.nodes.paragraph) return false;
    visit(node.attrs as Record<string, unknown>);
    return false; // don't descend into paragraph children
  });
}

export function useText(nodeId: string): TextHookResult | null {
  const node = useSceneNode(nodeId);

  return useMemo(() => {
    const textComp = node?.components.text;
    if (!textComp) return null;

    // Container-level fields — read directly from TextComponent
    const autoResize = textComp.autoResize ?? 'auto-width';
    const verticalAlign = textComp.verticalAlign ?? 'top';
    const maxLines = textComp.maxLines ?? null;

    // Parse the PM doc from the Y.XmlFragment
    let pmDoc: PMNode;
    try {
      const json = yXmlFragmentToProsemirrorJSON(textComp.doc);
      pmDoc = textSchema.nodeFromJSON(json);
    } catch {
      // Malformed fragment — return safe defaults with container fields intact
      return {
        exists: true,
        autoResize, verticalAlign, maxLines,
        textAlign: 'left', paragraphSpacing: 0,
        fontSize: 16, fontFamily: 'Inter', fontWeight: 400,
        color: '#000000',
        lineHeight: DEFAULT_LINE_HEIGHT,
        letterSpacing: DEFAULT_LETTER_SPACING,
        textDecoration: 'none', textCase: 'none',
      };
    }

    // Collect paragraph attrs
    const textAligns: ('left' | 'center' | 'right')[] = [];
    const paragraphSpacings: number[] = [];
    walkParagraphs(pmDoc, (attrs) => {
      if (attrs.textAlign) textAligns.push(attrs.textAlign as 'left' | 'center' | 'right');
      if (typeof attrs.paragraphSpacing === 'number') paragraphSpacings.push(attrs.paragraphSpacing);
    });

    // Collect run-level mark values
    const fontSizes: number[] = [];
    const fontFamilies: string[] = [];
    const fontWeights: number[] = [];
    const colors: string[] = [];
    const lineHeights: LineHeightValue[] = [];
    const letterSpacings: LetterSpacingValue[] = [];
    const textDecorations: string[] = [];
    const textCases: string[] = [];

    walkRuns(pmDoc, (markValues) => {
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
  }, [node]);
}
