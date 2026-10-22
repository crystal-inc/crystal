import * as Y from 'yjs';
import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { fc } from '@fast-check/vitest';
import { compactYjsJournal } from '../../../src/persistence/compactYjsJournal';
it.prop([
  fc.array(
    fc.tuple(fc.string({ maxLength: 20 }), fc.string({ maxLength: 80 })),
    { maxLength: 50 },
  ),
  fc.nat(),
])(
  'compaction at any persisted prefix retains subsequent map edits',
  (entries, split) => {
    const source = new Y.Doc();
    const updates: Uint8Array[] = [];
    source.on('update', (update) => updates.push(update.slice()));
    for (const [key, value] of entries) source.getMap('data').set(key, value);
    const through = split % (updates.length + 1);
    const snapshot = compactYjsJournal(null, updates.slice(0, through));
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, snapshot);
    for (const update of updates.slice(through))
      Y.applyUpdate(reopened, update);
    expect(reopened.getMap('data').toJSON()).toEqual(
      source.getMap('data').toJSON(),
    );
    expect(reopened.store.pendingStructs).toBeNull();
    source.destroy();
    reopened.destroy();
  },
);
