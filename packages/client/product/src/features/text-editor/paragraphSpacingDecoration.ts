import { firstParagraphPos } from '@repo/engine/nodes';
import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

/** The class on the document's first paragraph, whose spacing is never painted. */
export const FIRST_PARAGRAPH_CLASS = 'crystal-first-paragraph';

/**
 * The rule that drops the first paragraph's gap. A stylesheet rule rather than an
 * inline style: a decoration's inline style would be removed property by property
 * when the decoration moves, taking the paragraph's own `margin-top` with it.
 */
export const FIRST_PARAGRAPH_CSS = `.ProseMirror .${FIRST_PARAGRAPH_CLASS}{margin-top:0!important;}`;

/**
 * The editable lays paragraphs out as the canvas paints them: each paragraph's
 * spacing is a `margin-top` (the schema's `toDOM`), the gap between it and the
 * paragraph before it, and the document's first paragraph has no gap above it
 * whatever it stores. `toDOM` cannot know which paragraph is first, so this
 * marks that one (`FIRST_PARAGRAPH_CSS` zeroes its margin).
 */
export function paragraphSpacingDecorationPlugin(): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const pos = firstParagraphPos(state.doc);
        if (pos === null) return null;
        const paragraph = state.doc.nodeAt(pos)!;
        return DecorationSet.create(state.doc, [
          Decoration.node(pos, pos + paragraph.nodeSize, {
            class: FIRST_PARAGRAPH_CLASS,
          }),
        ]);
      },
    },
  });
}
