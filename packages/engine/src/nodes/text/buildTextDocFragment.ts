import type * as Y from 'yjs';
import { createStandaloneTextFragment } from './textDocFragment';

/** A single styled run of text within a paragraph. */
export interface TextDocRun {
  text: string;
  marks: ReadonlyArray<{ type: string; attrs?: Record<string, unknown> }>;
}

/** One paragraph: optional attrs (textAlign, paragraphSpacing, …) + its runs. */
export interface TextDocParagraph {
  attrs?: Record<string, unknown>;
  runs: ReadonlyArray<TextDocRun>;
}

/**
 * Build a `Y.XmlFragment` holding a populated PM text doc — one paragraph per
 * entry, each paragraph carrying its runs (text + typography marks). A paragraph
 * with no runs becomes an empty PM paragraph (`content: []`), which both an
 * empty text node and a blank line between paragraphs need.
 *
 * Maps the paragraph spec to PM-JSON, then delegates the standalone-fragment
 * materialization (own `Y.Doc` + the `textSchema`-bound round-trip) to
 * `createStandaloneTextFragment`. `SceneGraph.addNode` round-trips the returned
 * fragment into the workspace's `Y.Doc` when the node is added; the fragment is
 * the value importers assign to `TextComponent.doc`.
 */
export function buildTextDocFragment(
  paragraphs: ReadonlyArray<TextDocParagraph>,
): Y.XmlFragment {
  const docJson = {
    type: 'doc',
    content: paragraphs.map((p) => ({
      type: 'paragraph',
      ...(p.attrs ? { attrs: p.attrs } : {}),
      content: p.runs.map((run) => ({
        type: 'text',
        marks: run.marks,
        text: run.text,
      })),
    })),
  };

  return createStandaloneTextFragment(docJson);
}
