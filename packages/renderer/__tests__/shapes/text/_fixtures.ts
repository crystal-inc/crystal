import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import type { LayoutOptions } from '../../../src/shapes/text/types';

/**
 * Default no-wrap, no-truncation layout options. Pick this when the test
 * cares about content shape (line count, marks, prefixes) and not about
 * wrapping / truncation / vertical align.
 */
export const NO_WRAP_OPTS: LayoutOptions = {
  boxWidth: 10_000,
  boxHeight: 10_000,
  autoResize: 'auto-both',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
};

/** Helper to build a one-paragraph fragment with arbitrary attrs + text. */
export function makeFragmentFromPlainText(
  text: string,
  paragraphAttrs?: Partial<{
    textAlign: string;
    paragraphSpacing: number;
    paragraphIndent: number;
  }>,
): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  // ProseMirror disallows text(''), so an empty caret paragraph has no
  // text children. Mirrors the empty-doc state the editor produces.
  const paragraphContent = text.length === 0 ? [] : [textSchema.text(text)];
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(
      paragraphAttrs ?? null,
      paragraphContent,
    ),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

/**
 * Build a multi-paragraph fragment from an array of plain-text strings. An
 * empty string produces an empty paragraph (no text children) — mirroring the
 * shape the editor stores for a blank line between two paragraphs.
 */
export function makeFragmentFromParagraphs(texts: string[]): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const paragraphs = texts.map((text) => {
    const content = text.length === 0 ? [] : [textSchema.text(text)];
    return textSchema.nodes.paragraph!.create(null, content);
  });
  const docNode = textSchema.nodes.doc!.create(null, paragraphs);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

/**
 * Build a one-paragraph fragment whose single text node carries a `textCase`
 * mark with the given value. The schema models textCase as a mark with shape
 * `{ value: 'none' | 'upper' | 'lower' | 'title' | 'small-caps' }`.
 */
export function makeFragmentWithTextCaseMark(
  text: string,
  textCase: 'none' | 'upper' | 'lower' | 'title' | 'small-caps',
): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const mark = textSchema.marks.textCase!.create({ value: textCase });
  const textNode = textSchema.text(text, [mark]);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, [textNode]),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

/**
 * Build a fragment from a JSON-ish description so each test reads as a tree.
 * Each `paragraph` accepts attrs + an array of `{ text, marks? }` runs.
 */
export interface ParagraphSpec {
  type: 'paragraph';
  attrs?: Record<string, unknown>;
  runs: Array<{ text: string; marks?: Record<string, unknown> }>;
}

export interface ListSpec {
  type: 'bullet_list' | 'ordered_list';
  attrs?: Record<string, unknown>;
  items: Array<{
    attrs?: Record<string, unknown>;
    paragraphs: ParagraphSpec[];
  }>;
}

export function makeFragmentFromSpec(
  blocks: Array<ParagraphSpec | ListSpec>,
): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docContent = blocks.map(buildBlock);
  const docNode = textSchema.nodes.doc!.create(null, docContent);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

type PMNode = ReturnType<typeof textSchema.text>;

function buildBlock(spec: ParagraphSpec | ListSpec): PMNode {
  if (spec.type === 'paragraph') {
    return buildParagraph(spec);
  }
  const listType =
    spec.type === 'bullet_list'
      ? textSchema.nodes.bullet_list!
      : textSchema.nodes.ordered_list!;
  const items = spec.items.map((item) =>
    textSchema.nodes.list_item!.create(
      item.attrs ?? null,
      item.paragraphs.map(buildParagraph),
    ),
  );
  return listType.create(spec.attrs ?? null, items);
}

function buildParagraph(spec: ParagraphSpec): PMNode {
  const runs = spec.runs.map((r) => {
    const marks = Object.entries(r.marks ?? {}).map(([name, value]) =>
      textSchema.marks[name]!.create({ value }),
    );
    return textSchema.text(r.text, marks);
  });
  return textSchema.nodes.paragraph!.create(spec.attrs ?? null, runs);
}
