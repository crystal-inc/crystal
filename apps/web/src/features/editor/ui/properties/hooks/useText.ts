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

function fieldOrMixed<T>(values: Set<T>, fallback: T): TextFieldValue<T> {
  if (values.size === 0) return fallback;
  if (values.size === 1) return [...values][0] as T;
  return MIXED;
}

/**
 * Structural-equality variant of `fieldOrMixed` for tagged-union values like
 * `LineHeightValue` / `LetterSpacingValue`. JSON.stringify is fine here — the
 * values are flat `{ unit, value? }` records with no cycles or non-JSON
 * primitives, and the set never grows past a handful of distinct shapes.
 */
function fieldOrMixedStructural<T>(values: T[], fallback: T): TextFieldValue<T> {
  if (values.length === 0) return fallback;
  const first = JSON.stringify(values[0]);
  for (let i = 1; i < values.length; i++) {
    if (JSON.stringify(values[i]) !== first) return MIXED;
  }
  return values[0];
}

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
    const textAligns = new Set<'left' | 'center' | 'right'>();
    const paragraphSpacings = new Set<number>();
    walkParagraphs(pmDoc, (attrs) => {
      if (attrs.textAlign) textAligns.add(attrs.textAlign as 'left' | 'center' | 'right');
      if (typeof attrs.paragraphSpacing === 'number') paragraphSpacings.add(attrs.paragraphSpacing);
    });

    // Collect run-level mark values
    const fontSizes = new Set<number>();
    const fontFamilies = new Set<string>();
    const fontWeights = new Set<number>();
    const colors = new Set<string>();
    // lineHeight / letterSpacing are tagged-union shapes — reference equality
    // can't dedupe them, so collect into arrays and compare structurally below.
    const lineHeights: LineHeightValue[] = [];
    const letterSpacings: LetterSpacingValue[] = [];
    const textDecorations = new Set<string>();
    const textCases = new Set<string>();

    walkRuns(pmDoc, (markValues) => {
      fontSizes.add(markValue(markValues, 'fontSize', 16));
      fontFamilies.add(markValue(markValues, 'fontFamily', 'Inter'));
      fontWeights.add(markValue(markValues, 'fontWeight', 400));
      colors.add(markValue(markValues, 'color', '#000000'));
      lineHeights.push(markValue<LineHeightValue>(markValues, 'lineHeight', DEFAULT_LINE_HEIGHT));
      letterSpacings.push(markValue<LetterSpacingValue>(markValues, 'letterSpacing', DEFAULT_LETTER_SPACING));
      textDecorations.add(markValue(markValues, 'textDecoration', 'none'));
      textCases.add(markValue(markValues, 'textCase', 'none'));
    });

    return {
      exists: true,
      autoResize,
      verticalAlign,
      maxLines,
      textAlign: fieldOrMixed(textAligns, 'left'),
      paragraphSpacing: fieldOrMixed(paragraphSpacings, 0),
      fontSize: fieldOrMixed(fontSizes, 16),
      fontFamily: fieldOrMixed(fontFamilies, 'Inter'),
      fontWeight: fieldOrMixed(fontWeights, 400),
      color: fieldOrMixed(colors, '#000000'),
      lineHeight: fieldOrMixedStructural(lineHeights, DEFAULT_LINE_HEIGHT),
      letterSpacing: fieldOrMixedStructural(letterSpacings, DEFAULT_LETTER_SPACING),
      textDecoration: fieldOrMixed(textDecorations, 'none'),
      textCase: fieldOrMixed(textCases, 'none'),
    };
  }, [node]);
}
