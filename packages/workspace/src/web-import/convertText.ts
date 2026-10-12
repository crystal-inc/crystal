import { rgbaToHex, rgbaToHex8 } from '@repo/paint';
import type { WebImportLayerNode } from '@repo/api-contracts';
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
  // No captured line-height — approximate the CSS `normal` line box.
  return fontSize * 1.25;
}

/**
 * Pick the text node's auto-resize mode to absorb the font substitution.
 *
 * The captured `rect.width` was measured by the browser in the page's ORIGINAL
 * font; we render in a substituted family (Inter by default), whose metrics
 * differ, so trusting that width would clip or under-fill the text. Instead we
 * let the renderer — which measures the ACTUAL font at paint time — size the box:
 *
 *  - a single line aligned left → `auto-width` (grows to the content's true Inter
 *    width, anchored at the captured left edge);
 *  - anything multi-line, or centered / right / justified → `auto-height` (keeps
 *    the captured column width + alignment, grows downward as the text reflows).
 *
 * This never clips horizontally, preserves paragraph columns and alignment, and
 * lets labels self-size — without ever guessing a width-correction factor.
 *
 * KNOWN LIMITATION (multi-line only). When the substitute font is WIDER than the
 * page's original, multi-line text reflows to MORE lines and `auto-height` grows
 * the box downward, overlapping the next (absolutely-positioned) element — the
 * captured `fontSize` is correct; this is pure font-substitution reflow. The
 * single-line `auto-width` path is unaffected (labels self-size). A converter-side
 * fix can't "always work": guessing a width factor is the rejected approach above,
 * and `'fixed'` either still overflows or truncates the heading.
 * TODO(text-shrink-to-fit): the robust fix is a renderer-MEASURED shrink-to-fit
 * autoResize mode (the layout already measures the real font, so it can scale the
 * font down until the wrapped block fits the captured box). Cross-cutting text
 * feature → its own branch; then size imported text to the captured rect + that
 * mode.
 */
function resolveAutoResize(
  node: WebTextNode,
  fontSize: number,
): TextComponent['autoResize'] {
  if (node.text.measured) return 'auto-width';
  const { lineHeight, textAlign } = node.text;
  const lineHeightPx = effectiveLineHeightPx(fontSize, lineHeight);
  // `< 1.6 ×` line box ⇒ effectively a single line (slack covers tight padding).
  const singleLine = lineHeightPx > 0 && node.rect.height < lineHeightPx * 1.6;
  const leftAligned = textAlign === undefined || textAlign === 'left';
  return singleLine && leftAligned ? 'auto-width' : 'auto-height';
}

/**
 * Build the engine text component for a captured text node.
 *
 * Maps the captured run + typography marks into a single paragraph and hands it
 * to the engine's `buildTextDocFragment`, which returns the `Y.XmlFragment` the
 * text component stores. Emits the captured typography as engine marks —
 * fontSize / fontFamily / color always, plus lineHeight / letterSpacing /
 * textDecoration / textCase when present; paragraph alignment goes on the
 * paragraph attrs. Anything absent falls back to the engine's schema defaults.
 * Color is captured as normalized RGBA but the engine stores it as a hex
 * `color` mark. The captured `font-family` (often a CSS stack or a system font)
 * is resolved by the injected resolver (the product passes its font catalogue).
 */
export function convertText(
  node: WebTextNode,
  resolveFontFamily: FontFamilyResolver = firstFontFamily,
): TextComponent {
  const {
    characters,
    fontFamily,
    color,
    fontWeight,
    fontStyle,
    lineHeight,
    letterSpacing,
    textAlign,
    textCase,
    textDecoration,
  } = node.text;
  const fontSize =
    canonicalizeTextFontSize(node.text.fontSize) ?? DEFAULT_TEXT_FONT_SIZE;
  const colorHex = color.a < 1 ? rgbaToHex8(color) : rgbaToHex(color);

  const marks: { type: string; attrs: { value: unknown; tokenRef: null } }[] = [
    { type: 'fontSize', attrs: { value: fontSize, tokenRef: null } },
    {
      type: 'fontFamily',
      attrs: { value: resolveFontFamily(fontFamily), tokenRef: null },
    },
    { type: 'color', attrs: { value: colorHex, tokenRef: null } },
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
  // which is already a valid engine tagged-dimension value — pass it through.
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

  const fragment = buildTextDocFragment([
    {
      attrs: {
        textAlign: textAlign ?? 'left',
        paragraphSpacing: 0,
        paragraphIndent: node.text.paragraphIndent ?? 0,
      },
      runs: characters.length > 0 ? [{ text: characters, marks }] : [],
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
