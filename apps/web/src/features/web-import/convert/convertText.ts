import { rgbaToHex } from '@repo/paint';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { buildTextDocFragment, type TextComponent } from '@repo/engine/nodes';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';

type WebTextNode = Extract<WebImportLayerNode, { kind: 'text' }>;

/**
 * Build the engine text component for a captured text node.
 *
 * Maps the captured run + typography marks into a single paragraph and hands it
 * to the engine's `buildTextDocFragment`, which returns the `Y.XmlFragment` the
 * text component stores. The web-import format carries a narrow set of
 * typography fields (characters / fontSize / fontFamily / color), so only those
 * marks are emitted; everything else falls back to the engine's schema defaults.
 * Color is captured as normalized RGBA but the engine stores it as a hex
 * `color` mark. The captured `font-family` (often a CSS stack or a system font)
 * is resolved to a family this app can render — anything we don't ship maps to
 * Inter, silently (see `resolveAvailableFontFamily`).
 */
export function convertText(node: WebTextNode): TextComponent {
  const { characters, fontSize, fontFamily, color } = node.text;
  const colorHex = rgbaToHex({ r: color.r, g: color.g, b: color.b, a: color.a });

  const marks = [
    { type: 'fontSize', attrs: { value: fontSize, variableRef: null } },
    { type: 'fontFamily', attrs: { value: resolveAvailableFontFamily(fontFamily), variableRef: null } },
    { type: 'color', attrs: { value: colorHex, variableRef: null } },
  ];

  const fragment = buildTextDocFragment([
    {
      attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
      runs: characters.length > 0 ? [{ text: characters, marks }] : [],
    },
  ]);

  return {
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc: fragment,
  };
}
