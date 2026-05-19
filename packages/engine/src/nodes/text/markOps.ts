import * as Y from 'yjs';
import { EditorState } from 'prosemirror-state';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { textSchema } from './schema';

interface ApplyMarkOptions {
  variableRef?: string | null;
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
