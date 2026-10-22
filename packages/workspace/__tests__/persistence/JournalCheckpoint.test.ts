import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { compactYjsJournal } from '../../src/persistence/compactYjsJournal';

describe('persisted Yjs prefix compaction', () => {
  it('reconstructs every root and preserves updates newer than the captured prefix', () => {
    const source = new Y.Doc();
    const updates: Uint8Array[] = [];
    source.on('update', (update) => updates.push(update.slice()));
    source.getMap('pages').set('page', 'First');
    source.getMap('pluginData').set('plugin', 'kept');
    source.getMap('images').set('image', new Uint8Array([1, 4, 8]));
    const captured = updates.splice(0);
    source.getMap('pages').set('page', 'Newer');
    const snapshot = compactYjsJournal(null, captured);
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, snapshot);
    for (const update of updates) Y.applyUpdate(reopened, update);
    expect(reopened.getMap('pages').get('page')).toBe('Newer');
    expect(reopened.getMap('pluginData').get('plugin')).toBe('kept');
    expect(reopened.getMap('images').get('image')).toEqual(
      new Uint8Array([1, 4, 8]),
    );
    expect(reopened.store.pendingStructs).toBeNull();
    source.destroy();
    reopened.destroy();
  });
  it('refuses a prefix with missing Yjs clocks instead of checkpointing away the evidence', () => {
    const source = new Y.Doc();
    const updates: Uint8Array[] = [];
    source.on('update', (update) => updates.push(update.slice()));
    source.getMap('pages').set('page', 'First');
    source.getMap('pages').set('page', 'Later');
    expect(() => compactYjsJournal(null, [updates[1]!])).toThrow();
    source.destroy();
  });
});
