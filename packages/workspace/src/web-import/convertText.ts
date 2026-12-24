import { solidFill } from '@repo/paint';
import type { WebImportLayerNode, WebImportTextRun } from '@repo/api-contracts';
import {
  buildTextDocFragment,
  canonicalizeTextFontSize,
  DEFAULT_TEXT_FONT_SIZE,
  type TextComponent,
} from '@repo/engine/nodes';
import { firstFontFamily, type FontFamilyResolver } from './fontFamily';

type WebTextNode = Extract<WebImportLayerNode, { kind: 'text' }>;

/** Resolve a line's height in px from the captured fontSize + optional lineHeight. */
function effectiveLineHeightPx(
  fontSize: number,
  lineHeight: WebTextNode['text']['lineHeight'],
): number {
  if (lineHeight) {
    if (lineHeight.unit === 'px') return lineHeight.value;
    if (lineHeight.unit === 'percent')
      return (fontSize * lineHeight.value) / 100;
  }
  // No captured line-height: approximate the CSS `normal` line box.
  return fontSize * 1.25;
}

/** Measured fragments self-size; logical paragraphs retain their column. */
function resolveAutoResize(
  node: WebTextNode,
  fontSize: number,
): TextComponent['autoResize'] {
  const { lineHeight, textAlign } = node.text;
  const leftAligned = textAlign === undefined || textAlign === 'left';
  // A measured line hugs its glyphs, unless it is aligned in a wider box
  // (a field's value): that box is what the alignment is measured against.
  if (node.text.measured && leftAligned) return 'auto-width';
  const lineHeightPx = effectiveLineHeightPx(fontSize, lineHeight);
  // `< 1.6 ×` line box ⇒ effectively a single line (slack covers tight padding).
  const singleLine = lineHeightPx > 0 && node.rect.height < lineHeightPx * 1.6;
  return singleLine && leftAligned ? 'auto-width' : 'auto-height';
}

/** Preserve each captured run's typography in the editable text document. */
function convertRun(
  run: WebImportTextRun,
  resolveFontFamily: FontFamilyResolver,
) {
  const {
    characters,
    fontFamily,
    color,
    fontWeight,
    fontStyle,
    lineHeight,
    letterSpacing,
    textCase,
    textDecoration,
  } = run;
  const fontSize =
    canonicalizeTextFontSize(run.fontSize) ?? DEFAULT_TEXT_FONT_SIZE;

  const marks: { type: string; attrs: { value: unknown; tokenRef: null } }[] = [
    { type: 'fontSize', attrs: { value: fontSize, tokenRef: null } },
    {
      type: 'fontFamily',
      attrs: { value: resolveFontFamily(fontFamily), tokenRef: null },
    },
    { type: 'fills', attrs: { value: [solidFill(color)], tokenRef: null } },
  ];
  // Weight + italic recovered by the capture's computed-style pass (the extractor drops them);
  // omitted when default, so a bold heading no longer imports as regular.
  if (fontWeight)
    marks.push({
      type: 'fontWeight',
      attrs: { value: fontWeight, tokenRef: null },
    });
  if (fontStyle === 'italic')
    marks.push({
      type: 'fontStyle',
      attrs: { value: 'italic', tokenRef: null },
    });
  // The contract carries lineHeight/letterSpacing as `{ unit: 'px'|'percent', value }`,
  // which is already a valid engine tagged-dimension value: pass it through.
  if (lineHeight)
    marks.push({
      type: 'lineHeight',
      attrs: { value: lineHeight, tokenRef: null },
    });
  if (letterSpacing)
    marks.push({
      type: 'letterSpacing',
      attrs: { value: letterSpacing, tokenRef: null },
    });
  if (textDecoration && textDecoration !== 'none') {
    marks.push({
      type: 'textDecoration',
      attrs: { value: textDecoration, tokenRef: null },
    });
  }
  if (textCase && textCase !== 'none') {
    marks.push({
      type: 'textCase',
      attrs: { value: textCase, tokenRef: null },
    });
  }

  return { text: characters, marks };
}

export function convertText(
  node: WebTextNode,
  resolveFontFamily: FontFamilyResolver = firstFontFamily,
): TextComponent {
  const fontSize =
    canonicalizeTextFontSize(node.text.fontSize) ?? DEFAULT_TEXT_FONT_SIZE;
  const fragment = buildTextDocFragment([
    {
      attrs: {
        textAlign: node.text.textAlign ?? 'left',
        textWrapStrategy: node.text.wrapStrategy ?? 'wrap',
        paragraphSpacing: 0,
        paragraphIndent: node.text.paragraphIndent ?? 0,
      },
      runs: (node.text.runs ?? [node.text])
        .filter((run) => run.characters.length > 0)
        .map((run) => convertRun(run, resolveFontFamily)),
    },
  ]);

  return {
    autoResize: resolveAutoResize(node, fontSize),
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc: fragment,
  };
}
