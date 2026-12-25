import * as Y from 'yjs';
import type { DocumentMigration } from '../types';

/** Historical literals of this transition; never the current model's values. */
const META = 'meta';
const STORE_VERSION = 'storeVersion';
const FROM_VERSION = 6;
const TO_VERSION = 7;

/**
 * Schema 7 introduces the node `prototype` component (one value under the
 * node's `prototype` key). A schema-6 document carries none, so the only
 * change is the version itself. Raising it is the point: stable 1.0.8 (schema
 * 6) drops the key from the copies it makes and throws on an instance that
 * overrides it, so it must refuse schema 7 instead of half-reading it
 * (`docs/compatibility/schema-7-prototype.md`).
 *
 * The step mutates the hydrated document, so every item and its causal
 * history survive. A document already at 7 is returned unchanged.
 */
export const prototypeYjsV7: DocumentMigration = {
  id: 'yjs-007-prototype',
  fromVersion: FROM_VERSION,
  toVersion: TO_VERSION,
  migrate(source) {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, source);
      const meta = doc.getMap<unknown>(META);
      const version = meta.get(STORE_VERSION);
      if (version === TO_VERSION) return source;
      if (version !== FROM_VERSION)
        throw new Error(`Expected workspace schema ${FROM_VERSION}`);
      meta.set(STORE_VERSION, TO_VERSION);
      return Y.encodeStateAsUpdate(doc);
    } finally {
      doc.destroy();
    }
  },
};
