import * as Y from 'yjs';
import { EditorState, TextSelection } from 'prosemirror-state';
import type { Mark, MarkType } from 'prosemirror-model';
import { wrapInList, liftListItem } from 'prosemirror-schema-list';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { textSchema } from './schema';
import { canonicalizeTextFontSize } from './textCreationProperties';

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
/**
 * Find the PM positional range of the paragraph containing `pos` inside the
 * given Y fragment. Useful for "apply to current paragraph" semantics when
 * the cursor is collapsed — e.g. clicking Align Center in the property panel
 * with the caret in one paragraph should re-align only that paragraph, not
 * the whole text node.
 *
 * Returns inclusive content range `{ from: $pos.start(d), to: $pos.end(d) }`
 * where `d` is the paragraph depth. `nodesBetween(from, to, …)` over that
 * range visits the paragraph itself, so writes that walk paragraphs (e.g.
 * `applyParagraphAttrToYFragment`, `applyListKindToYFragment`) target only
 * the containing paragraph.
 *
 * Returns `null` if `pos` doesn't resolve inside a paragraph (malformed
 * fragment or out-of-bounds position) — callers should fall back to a
 * no-op or whole-doc write.
 */
export function findParagraphRangeAt(
  yFragment: Y.XmlFragment,
  pos: number,
): { from: number; to: number } | null {
  const json = yXmlFragmentToProsemirrorJSON(yFragment);
  const doc = textSchema.nodeFromJSON(json);
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  let $pos;
  try {
    $pos = doc.resolve(clamped);
  } catch {
    return null;
  }
  for (let d = $pos.depth; d >= 0; d--) {
    if ($pos.node(d).type === textSchema.nodes.paragraph) {
      return { from: $pos.start(d), to: $pos.end(d) };
    }
  }
  return null;
}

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

  let canonicalValue = value;
  if (markName === 'fontSize') {
    const fontSize = canonicalizeTextFontSize(value);
    if (fontSize === null) return;
    canonicalValue = fontSize;
  }

  const json = yXmlFragmentToProsemirrorJSON(yFragment);
  const doc = textSchema.nodeFromJSON(json);
  const range = options.range ?? { from: 0, to: doc.content.size };
  const mark = markSpec.create({
    value: canonicalValue,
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

export type ListKind = 'none' | 'bullet' | 'ordered';

/**
 * Wrap (or unwrap) every paragraph within the given range as a list item of
 * the requested kind. `none` lifts each list-item out so the paragraph
 * returns to top-level; `bullet` / `ordered` wraps in the corresponding
 * list node, lifting first if the paragraph is already in a different
 * list (so the user toggles between list flavours cleanly instead of
 * nesting one inside another).
 *
 * Like the other apply helpers here, the headless PM state runs the
 * upstream `wrapInList` / `liftListItem` commands so list semantics
 * (merging adjacent lists, list-item splitting, etc.) match what the
 * live editor produces via Mod+Shift+8 / Mod+Shift+7. Runs inside
 * whatever Yjs transaction the caller has open — no transact() of its
 * own.
 */
export function applyListKindToYFragment(
  yFragment: Y.XmlFragment,
  kind: ListKind,
  options: ApplyParagraphAttrOptions = {},
): void {
  const json = yXmlFragmentToProsemirrorJSON(yFragment);
  const initialDoc = textSchema.nodeFromJSON(json);
  const range = options.range ?? { from: 0, to: initialDoc.content.size };

  // Selection that spans the affected paragraph range; wrapInList /
  // liftListItem both operate on the current selection.
  const selectionAnchor =
    options.range === undefined
      ? TextSelection.create(
          initialDoc,
          Math.min(1, initialDoc.content.size),
          Math.max(1, initialDoc.content.size - 1),
        )
      : TextSelection.create(initialDoc, range.from, range.to);
  let state = EditorState.create({ schema: textSchema, doc: initialDoc, selection: selectionAnchor });

  /** Run a PM command on the current state, swap state with the result if
   *  the command produced a transaction. */
  const run = (cmd: ReturnType<typeof wrapInList>): boolean => {
    let nextTr: ReturnType<typeof state.tr.setNodeMarkup> | null = null;
    cmd(state, (tr) => { nextTr = tr; });
    if (!nextTr) return false;
    state = state.apply(nextTr);
    return true;
  };

  // Always lift first — turns a list-of-X into a flat sequence so the
  // subsequent wrap targets uniform paragraphs. liftListItem iterates,
  // so loop until it can't lift any further (each pass removes one
  // level of list nesting).
  const lift = liftListItem(textSchema.nodes.list_item!);
  while (run(lift)) { /* keep peeling */ }

  if (kind === 'bullet') {
    run(wrapInList(textSchema.nodes.bullet_list!));
  } else if (kind === 'ordered') {
    run(wrapInList(textSchema.nodes.ordered_list!));
  }

  prosemirrorJSONToYXmlFragment(textSchema, state.doc.toJSON(), yFragment);
}
