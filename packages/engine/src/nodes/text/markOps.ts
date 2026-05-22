import * as Y from 'yjs';
import { EditorState } from 'prosemirror-state';
import type { Mark, MarkType } from 'prosemirror-model';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { textSchema } from './schema';

/**
 * Read the active mark of `type` at the current PM selection.
 *
 * Collapsed cursor: prefers `storedMarks` over `$from.marks()` so the value
 * the next-typed character will inherit wins over the surrounding mark.
 *
 * Range selection: scans inline text nodes inside the range and returns the
 * first matching mark. `$from.marks()` is unreliable here — for a range that
 * spans paragraph boundaries (e.g. `0..docSize`), `$from` is positioned
 * before any inline content and `marks()` returns an empty array, so a
 * naive read would report "no mark active" even when the range is fully
 * styled. Returns `null` if no inline text in the range carries the mark.
 */
export function findActiveMark(state: EditorState, type: MarkType): Mark | null {
  const { empty, from, to, $from } = state.selection;
  if (empty) {
    const current = state.storedMarks ?? $from.marks();
    return current.find((m) => m.type === type) ?? null;
  }
  let found: Mark | null = null;
  state.doc.nodesBetween(from, to, (node) => {
    if (found) return false;
    if (node.isText) {
      const match = node.marks.find((m) => m.type === type);
      if (match) found = match;
    }
    return !found;
  });
  return found;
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
