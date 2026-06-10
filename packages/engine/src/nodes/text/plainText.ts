import * as Y from 'yjs';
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
 *
 * Defensive: returns `''` for a non-fragment / undefined input (matching the
 * `fragment instanceof Y.XmlFragment` guard the doc scanners use) and for a
 * malformed PM doc that fails to parse, so a portable-spec serializer never
 * throws on a missing or corrupt text fragment.
 */
export function readPlainText(yFragment: unknown): string {
  if (!(yFragment instanceof Y.XmlFragment)) return '';
  try {
    const json = yXmlFragmentToProsemirrorJSON(yFragment);
    const doc = textSchema.nodeFromJSON(json);
    return doc.textBetween(0, doc.content.size, '\n');
  } catch {
    return '';
  }
}

/**
 * Count the top-level BLOCK nodes (paragraphs / lists) in a Y.XmlFragment's PM
 * doc — i.e. how many block boundaries the doc carries.
 *
 * This is the CORRECT multi-paragraph detector, distinct from
 * `readPlainText(fragment).includes('\n')`: that cheap proxy false-positives
 * because `setPlainTextOnYFragment` writes a literal typed '\n' INTO a single
 * paragraph's text run (one block, but `readPlainText` would still surface the
 * '\n' from `textBetween`). Counting `doc.childCount` answers "how many real
 * block boundaries exist" regardless of inline newline characters — which is
 * exactly what consumers mapping char offsets → PM positions need, since each
 * block boundary costs 2 PM positions but only 1 char in the '\n'-joined view.
 *
 * Defensive in the same way as `readPlainText`: a non-fragment / undefined
 * input or a malformed PM doc returns 0.
 */
export function countTextBlocks(yFragment: unknown): number {
  if (!(yFragment instanceof Y.XmlFragment)) return 0;
  try {
    const json = yXmlFragmentToProsemirrorJSON(yFragment);
    const doc = textSchema.nodeFromJSON(json);
    return doc.childCount;
  } catch {
    return 0;
  }
}
