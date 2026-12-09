/**
 * A deterministic stand-in for render-core's text outlines in browser tests,
 * which cannot load render-core: each laid-out line is one solid bar as wide as
 * its characters, laid out from the occurrence's own text and box. The product
 * provider and the SVG serializer stay real.
 */
import { readPlainText } from '@repo/engine/nodes';
import type { TextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';

export interface FakeTextLayout {
  /** Width of one character, in px. */
  readonly charWidth: number;
  /** Line height, in px; each bar is 18 tall, 6 below its line top. */
  readonly lineHeight: number;
  /** Words per line for an occurrence box this wide. */
  readonly wordsPerLine: (boxWidth: number) => number;
}

export function fakeTextOutlineSource(
  layout: FakeTextLayout,
): TextLayoutSource {
  return {
    getLayoutSnapshot: () => null,
    getTextOutlinesForOccurrence: ({ node }) => {
      const text = node.components.text;
      if (!text) return null;
      const words = readPlainText(text.doc).split(' ');
      const perLine = layout.wordsPerLine(node.components.transform.width);
      const outlines = [];
      for (let index = 0; index < words.length; index += perLine) {
        const line = words.slice(index, index + perLine).join(' ');
        const top = (index / perLine) * layout.lineHeight + 6;
        const width = line.length * layout.charWidth;
        outlines.push({
          paragraph: 0,
          span: 0,
          rgba: null,
          d: `M0 ${top}H${width}V${top + 18}H0Z`,
          bounds: { x: 0, y: top, width, height: 18 },
        });
      }
      return { revision: 1, outlines };
    },
  };
}
