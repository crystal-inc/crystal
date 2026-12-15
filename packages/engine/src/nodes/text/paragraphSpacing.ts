import type { Node as PMNode } from 'prosemirror-model';

/**
 * Paragraph spacing is the gap BETWEEN paragraphs. The value a paragraph stores
 * is the gap ABOVE it, between it and the paragraph before it, so the
 * document's first paragraph (in document order, descending into lists) has no
 * gap drawn above it whatever it stores. render-core's layout (`gap_above`),
 * which paints the canvas, applies it this way to every paragraph, list
 * paragraphs included; every other reader of `paragraphSpacing` (the editing
 * overlay, the inspector, importers, the `.crystal` agent view, lint) follows
 * the same rule. (The renderer's TypeScript layout, used only for a first-line
 * baseline, still puts `listSpacing` above a list item's first paragraph.)
 */

/**
 * The position of the document's first paragraph, the one whose spacing is
 * never painted, or `null` when the document holds none.
 */
export function firstParagraphPos(doc: PMNode): number | null {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name === 'paragraph') {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}
