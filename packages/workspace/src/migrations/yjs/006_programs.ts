import * as Y from 'yjs';
import type { DocumentMigration } from '../types';

/** Historical literals of this transition; never the current model's values. */
const META = 'meta';
const STORE_VERSION = 'storeVersion';
const FROM_VERSION = 5;
const TO_VERSION = 6;

/**
 * Schema 6 introduces document programs. Their Yjs root (`programs`) starts
 * empty, and an empty root carries no bytes, so the only change is the version
 * itself. Raising it is the point: a released 1.0.0 client refuses schema 6
 * instead of dropping programs it cannot read (owner decision, forced update).
 *
 * The step mutates the hydrated document, so every item and its causal
 * history survive. A document already at 6 is returned unchanged.
 */
export const programsYjsV6: DocumentMigration = {
  id: 'yjs-006-programs',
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
