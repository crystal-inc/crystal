import { useMemo } from 'react';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import type { Node as PMNode } from 'prosemirror-model';

export const MIXED = Symbol('mixed');
export type TextFieldValue<T> = T | typeof MIXED;

export interface TextHookResult {
  exists: boolean;
  // Container-level fields (never MIXED — apply to the whole bounding box)
  autoResize: 'auto-width' | 'auto-height' | 'fixed';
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
  lineHeight: TextFieldValue<number | 'auto'>;
  letterSpacing: TextFieldValue<number>;
  textDecoration: TextFieldValue<string>;
  textTransform: TextFieldValue<string>;
}

function fieldOrMixed<T>(values: Set<T>, fallback: T): TextFieldValue<T> {
  if (values.size === 0) return fallback;
  if (values.size === 1) return [...values][0] as T;
  return MIXED;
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
        color: '#000000', lineHeight: 'auto',
        letterSpacing: 0, textDecoration: 'none', textTransform: 'none',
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
    const lineHeights = new Set<number | 'auto'>();
    const letterSpacings = new Set<number>();
    const textDecorations = new Set<string>();
    const textTransforms = new Set<string>();

    walkRuns(pmDoc, (markValues) => {
      fontSizes.add(markValues.fontSize !== undefined ? (markValues.fontSize as number) : 16);
      fontFamilies.add(markValues.fontFamily !== undefined ? (markValues.fontFamily as string) : 'Inter');
      fontWeights.add(markValues.fontWeight !== undefined ? (markValues.fontWeight as number) : 400);
      colors.add(markValues.color !== undefined ? (markValues.color as string) : '#000000');
      lineHeights.add(markValues.lineHeight !== undefined ? (markValues.lineHeight as number | 'auto') : 'auto');
      letterSpacings.add(markValues.letterSpacing !== undefined ? (markValues.letterSpacing as number) : 0);
      textDecorations.add(markValues.textDecoration !== undefined ? (markValues.textDecoration as string) : 'none');
      textTransforms.add(markValues.textTransform !== undefined ? (markValues.textTransform as string) : 'none');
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
      lineHeight: fieldOrMixed(lineHeights, 'auto'),
      letterSpacing: fieldOrMixed(letterSpacings, 0),
      textDecoration: fieldOrMixed(textDecorations, 'none'),
      textTransform: fieldOrMixed(textTransforms, 'none'),
    };
  }, [node]);
}
