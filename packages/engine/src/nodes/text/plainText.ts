import type * as Y from 'yjs';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { textSchema } from './schema';

/**
 * Replace a text node's entire content with a single paragraph of plain text.
 *
 * Mirrors the write-back pattern in `applyMarkToYFragment` / `createInitialTextDoc`:
 * builds a fresh PM doc (one paragraph holding the given text — or an empty
 * paragraph for `''`) and syncs it into the Y.XmlFragment via
 * `prosemirrorJSONToYXmlFragment`. y-prosemirror's `ySyncPlugin` picks up the
 * change and updates any live PM view.
 *
 * Plain-text only by design — paragraph attrs, inline marks, and lists are
 * dropped. Mark / paragraph / list edits go through their own ops. Runs inside
 * whatever Yjs transaction the caller has open — no `transact()` of its own.
 */
export function setPlainTextOnYFragment(yFragment: Y.XmlFragment, text: string): void {
  const paragraph =
    text.length > 0
      ? textSchema.nodes.paragraph!.create(null, textSchema.text(text))
      : textSchema.nodes.paragraph!.create(null);
  const doc = textSchema.nodes.doc!.create(null, [paragraph]);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), yFragment);
}

/**
 * Read the plain-text content of a Y.XmlFragment, joining block boundaries with
 * newlines. Inverse of `setPlainTextOnYFragment` for single-paragraph docs;
 * multi-paragraph docs collapse to newline-separated text. Drops all mark /
 * formatting information.
 */
export function readPlainText(yFragment: Y.XmlFragment): string {
  const json = yXmlFragmentToProsemirrorJSON(yFragment);
  const doc = textSchema.nodeFromJSON(json);
  return doc.textBetween(0, doc.content.size, '\n');
}
