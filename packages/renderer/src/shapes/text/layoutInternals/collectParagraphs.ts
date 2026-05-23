/**
 * Structural subset of a ProseMirror node we feed through the layout
 * pipeline. The full PM type pulls a heavyweight schema in; this matches
 * what `yXmlFragmentToProsemirrorJSON` returns and what the layout passes
 * around internally.
 */
export type Block = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Block[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

export interface ParagraphCollect {
  block: Block;
  ancestors: Block[];
  paragraphIndex: number;
  /** True if this paragraph is the first child paragraph of its list_item (if any). */
  isFirstParagraphInListItem: boolean;
  /**
   * PM document position where this paragraph's *content* begins — i.e. the
   * position just after the paragraph's opening token. A text run starting at
   * the very first character of the paragraph has `pmStart === pmContentStart`.
   */
  pmContentStart: number;
}

/**
 * Flatten a PM doc tree into a sequence of paragraph descriptors carrying
 * their ancestor chain, paragraph index, and the PM content-start position.
 * The walker mirrors PM's position model: each non-doc block contributes +1
 * for its open token, +1 for its close token, and text nodes contribute
 * `text.length`.
 */
export function collectParagraphs(root: Block): ParagraphCollect[] {
  const out: ParagraphCollect[] = [];
  let paragraphIndex = 0;
  // `pmCursor` tracks the PM document position at the current walk step.
  // Position 0 is inside the doc node, just before its first child — PM
  // positions are relative to the doc's content, so we don't count the doc's
  // open/close tokens. Every other block contributes +1 for its open token
  // before recursing, +1 for its close token after, and text nodes contribute
  // text.length (no structural tokens).
  let pmCursor = 0;
  const walk = (node: Block, ancestors: Block[]): void => {
    const isDoc = ancestors.length === 0 && node.type === 'doc';
    if (!isDoc) pmCursor += 1; // enter this block
    if (node.type === 'text') {
      pmCursor += (node.text ?? '').length;
      return;
    }
    const isListItem = node.type === 'list_item';
    let firstParagraphSeen = false;
    for (const child of node.content ?? []) {
      if (child.type === 'paragraph') {
        // Paragraph opens here — content starts one past the open token.
        pmCursor += 1; // paragraph open
        out.push({
          block: child,
          ancestors: [...ancestors, node],
          paragraphIndex,
          isFirstParagraphInListItem: isListItem && !firstParagraphSeen,
          pmContentStart: pmCursor,
        });
        firstParagraphSeen = true;
        paragraphIndex++;
        // Account for the paragraph's text content + close token without
        // re-emitting it: each text child advances by text.length and the
        // close adds +1.
        for (const inline of child.content ?? []) {
          if (inline.type === 'text') {
            pmCursor += (inline.text ?? '').length;
          } else {
            // Non-text inline (e.g. future inline blocks) — treat as opaque
            // with size 1 to stay aligned with PM's leaf-node convention.
            pmCursor += 1;
          }
        }
        pmCursor += 1; // paragraph close
      } else {
        walk(child, [...ancestors, node]);
      }
    }
    if (!isDoc) pmCursor += 1; // exit this block
  };
  walk(root, []);
  return out;
}
