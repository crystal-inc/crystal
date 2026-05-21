import * as Y from 'yjs';
import { EditorState } from 'prosemirror-state';
import type { Mark, MarkType } from 'prosemirror-model';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { textSchema } from './schema';

/**
 * Read the active mark of `type` at the current PM selection. Considers
 * `storedMarks` first (the mark a future-typed character would inherit),
 * then the selection's `$from.marks()`. Returns `null` if not present.
 *
 * Shared by `toggleBold` / `toggleItalic` / `toggleUnderline` / `toggleStrike`
 * (all in `commands.ts`) to avoid four copies of the same lookup preamble.
 */
export function findActiveMark(state: EditorState, type: MarkType): Mark | null {
  const current = state.storedMarks ?? state.selection.$from.marks();
  return current.find((m) => m.type === type) ?? null;
}

interface ApplyMarkOptions {
  variableRef?: string | null;
  range?: { from: number; to: number };
}

interface ApplyParagraphAttrOptions {
  range?: { from: number; to: number };
}

/**
 * Apply a typography mark across a range of the given Y.XmlFragment.
 *
 * Reads the fragment, opens a headless PM state, dispatches `addMark`, syncs the
 * resulting doc back. Idempotent. Runs inside whatever Yjs transaction the
 * caller has open — no transact() of its own.
 *
 * Default range is the whole doc; pass `options.range` for narrower binds.
 */
export function applyMarkToYFragment(
  yFragment: Y.XmlFragment,
  markName: string,
  value: unknown,
  options: ApplyMarkOptions = {},
): void {
  const markSpec = textSchema.marks[markName];
  if (!markSpec) {
    throw new Error(`applyMarkToYFragment: unknown mark "${markName}"`);
  }

  const json = yXmlFragmentToProsemirrorJSON(yFragment);
  const doc = textSchema.nodeFromJSON(json);
  const range = options.range ?? { from: 0, to: doc.content.size };
  const mark = markSpec.create({
    value,
    variableRef: options.variableRef ?? null,
  });
  const tr = EditorState.create({ schema: textSchema, doc }).tr.addMark(
    range.from,
    range.to,
    mark,
  );
  prosemirrorJSONToYXmlFragment(textSchema, tr.doc.toJSON(), yFragment);
}

/**
 * Apply a paragraph-level attribute to every paragraph node within the given
 * range of the Y.XmlFragment.
 *
 * Reads the fragment, opens a headless PM state, visits paragraph nodes via
 * `nodesBetween`, calls `setNodeMarkup` for each to update their attrs, then
 * writes the resulting doc back into the fragment. Runs inside whatever Yjs
 * transaction the caller has open — no transact() of its own.
 *
 * Default range is the whole doc; pass `options.range` for narrower application.
 */
export function applyParagraphAttrToYFragment(
  yFragment: Y.XmlFragment,
  attrName: string,
  value: unknown,
  options: ApplyParagraphAttrOptions = {},
): void {
  const json = yXmlFragmentToProsemirrorJSON(yFragment);
  const doc = textSchema.nodeFromJSON(json);
  const range = options.range ?? { from: 0, to: doc.content.size };
  let tr = EditorState.create({ schema: textSchema, doc }).tr;
  doc.nodesBetween(range.from, range.to, (node, pos) => {
    if (node.type !== textSchema.nodes.paragraph) return;
    tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attrName]: value });
    return false; // don't descend into paragraph children
  });
  prosemirrorJSONToYXmlFragment(textSchema, tr.doc.toJSON(), yFragment);
}
