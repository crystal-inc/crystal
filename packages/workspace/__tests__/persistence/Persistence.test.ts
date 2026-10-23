import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Persistence } from '../../src/persistence/Persistence';

const observers = (doc: Y.Doc, event: string) =>
  (doc as unknown as { _observers: Map<string, Set<unknown>> })._observers.get(
    event,
  )?.size ?? 0;

describe('Persistence', () => {
  it('loads stored state with nobody listening for updates, then persists later edits', async () => {
    const name = `persistence-${crypto.randomUUID()}`;
    const first = new Y.Doc();
    const writer = new Persistence(name, first);
    await writer.whenSynced();
    first.getMap('m').set('stored', 'value');
    await writer.destroy();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Any 'update' listener makes Yjs encode the whole loaded state into an
    // update message; the provider's own listener would only discard it.
    const doc = new Y.Doc();
    const listening: number[] = [];
    doc.on('afterTransaction', (transaction) => {
      if (transaction.origin !== null && transaction.origin !== undefined)
        listening.push(observers(doc, 'update'));
    });
    const persistence = new Persistence(name, doc);
    await persistence.whenSynced();
    expect(doc.getMap('m').get('stored')).toBe('value');
    expect(listening).toEqual([0]);

    doc.getMap('m').set('later', 'edit');
    await persistence.destroy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const reopened = new Y.Doc();
    const reader = new Persistence(name, reopened);
    await reader.whenSynced();
    expect(reopened.getMap('m').toJSON()).toEqual({
      stored: 'value',
      later: 'edit',
    });
    await reader.destroy();
  });
});
