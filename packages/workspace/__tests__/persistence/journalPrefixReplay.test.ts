import * as Y from 'yjs';
import { expect, it, vi } from 'vitest';
import { compactYjsJournal } from '../../src/persistence/compactYjsJournal';
import { JournalPersistence } from '../../src/persistence/JournalPersistence';
import { replayJournalPrefix } from '../../src/persistence/replayJournalPrefix';
import type {
  ReplayedCheckpoint,
  WorkspaceJournal,
} from '../../src/persistence/types';

const origin = {};
/** Two authors, overwritten values, deletions and rich text with redundant marks. */
function history() {
  const updates: Uint8Array[] = [];
  const first = new Y.Doc();
  const second = new Y.Doc();
  const record = (update: Uint8Array) => updates.push(update.slice());
  first.on('update', (update: Uint8Array) => {
    record(update);
    Y.applyUpdate(second, update, origin);
  });
  second.on('update', (update: Uint8Array, from: unknown) => {
    if (from === origin) return;
    record(update);
    Y.applyUpdate(first, update, origin);
  });
  const nodes = first.getMap('nodes');
  for (let index = 0; index < 20; index++)
    nodes.set(`node-${index % 5}`, { index });
  second.getMap('nodes').delete('node-1');
  const text = second.getText('body');
  text.insert(0, 'Crystal design');
  text.format(0, 7, { bold: true });
  text.format(3, 4, { bold: null });
  text.delete(2, 6);
  return { updates, final: second };
}
const load = (updates: Uint8Array[], checkpoint: Uint8Array | null = null) => ({
  checkpoint,
  updates,
  sequence: String(updates.length),
});

it('encodes exactly what rebuilding the prefix in a fresh document gives', () => {
  const { updates, final } = history();
  const doc = new Y.Doc();
  const replayed = replayJournalPrefix(doc, load(updates), origin);
  const snapshot = replayed.encode();
  expect(snapshot).toEqual(compactYjsJournal(null, updates));

  const reopened = new Y.Doc();
  Y.applyUpdate(reopened, snapshot!);
  expect(reopened.getMap('nodes').toJSON()).toEqual(
    final.getMap('nodes').toJSON(),
  );
  expect(reopened.getText('body').toDelta()).toEqual(
    final.getText('body').toDelta(),
  );

  const checkpoint = compactYjsJournal(null, updates.slice(0, 9));
  const tail = updates.slice(9);
  const resumed = replayJournalPrefix(
    new Y.Doc(),
    load(tail, checkpoint),
    origin,
  );
  expect(resumed.encode()).toEqual(compactYjsJournal(checkpoint, tail));
  expect(resumed.size).toEqual({
    checkpointBytes: checkpoint.byteLength,
    updateCount: tail.length,
    updateBytes: tail.reduce((sum, { byteLength }) => sum + byteLength, 0),
    largestUpdateBytes: Math.max(...tail.map(({ byteLength }) => byteLength)),
  });
});
it('refuses a prefix with a missing update', () => {
  const { updates } = history();
  updates.splice(1, 1);
  const replayed = replayJournalPrefix(new Y.Doc(), load(updates), origin);
  expect(replayed.encode()).toBeNull();
});
it.each<[string, (doc: Y.Doc) => void]>([
  ['a local edit', (doc) => doc.getMap('nodes').set('local', 1)],
  ['a local deletion', (doc) => doc.getMap('nodes').delete('node-0')],
  [
    'an update from elsewhere',
    (doc) => {
      const other = new Y.Doc();
      other.getMap('nodes').set('other', 1);
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), 'network');
    },
  ],
])('refuses a document that also holds %s', (_name, change) => {
  const doc = new Y.Doc();
  const replayed = replayJournalPrefix(doc, load(history().updates), origin);
  change(doc);
  expect(replayed.encode()).toBeNull();
});
it('refuses a document that was not empty, or that an observer wrote to', () => {
  const { updates } = history();
  const used = new Y.Doc();
  used.getMap('nodes').set('earlier', 1);
  expect(replayJournalPrefix(used, load(updates), origin).encode()).toBeNull();

  const observed = new Y.Doc();
  observed.getMap('nodes').observe((_event, { origin: from }) => {
    if (from === origin) observed.getMap('seen').set('count', 1);
  });
  expect(
    replayJournalPrefix(observed, load(updates), origin).encode(),
  ).toBeNull();
});

function journalOf(updates: Uint8Array[]) {
  const offers: ReplayedCheckpoint[] = [];
  const journal: WorkspaceJournal = {
    load: async () => load(updates.map((update) => update.slice())),
    append: async ({ update, operationId }) => {
      updates.push(update.slice());
      return {
        libraryId: 'library',
        workspaceId: 'doc',
        operationId,
        sequence: String(updates.length),
      };
    },
    publishMigration: async () => {
      throw new Error('Not used here');
    },
    checkpoint: async () => {},
    resolveReceipt: async () => null,
    offerCheckpoint: vi.fn((offer) => void offers.push(offer)),
    flush: async () => {},
  };
  return { journal, offers };
}
it('offers the replayed prefix once, before the first edit can land', async () => {
  const { updates } = history();
  const expected = compactYjsJournal(null, updates);
  const count = updates.length;
  const { journal, offers } = journalOf(updates);
  let encoded: Uint8Array | null = null;
  vi.mocked(journal.offerCheckpoint!).mockImplementation((offer) => {
    offers.push(offer);
    encoded = offer.encode();
  });
  const doc = new Y.Doc();
  const persistence = new JournalPersistence(journal, 'doc', doc);
  await persistence.whenSynced();
  doc.getMap('nodes').set('edit', 1);
  await persistence.flush();
  expect(offers).toHaveLength(1);
  expect(offers[0]).toMatchObject({
    streamId: 'doc',
    throughSequence: String(count),
  });
  expect(encoded).toEqual(expected);

  // Checkpoint plus the later edits is still the whole document.
  const reopened = new Y.Doc();
  Y.applyUpdate(reopened, encoded!);
  for (const update of updates.slice(count)) Y.applyUpdate(reopened, update);
  expect(reopened.getMap('nodes').toJSON()).toEqual(
    doc.getMap('nodes').toJSON(),
  );
  await persistence.destroy();
});
it('opens the document even if its checkpoint cannot be encoded or stored', async () => {
  const { updates } = history();
  const { journal } = journalOf(updates);
  vi.mocked(journal.offerCheckpoint!).mockImplementation(() => {
    throw new RangeError('Array buffer allocation failed');
  });
  const doc = new Y.Doc();
  const persistence = new JournalPersistence(journal, 'doc', doc);
  await persistence.whenSynced();
  doc.getMap('nodes').set('edit', 1);
  await persistence.flush();
  expect(persistence.getSnapshot()).toMatchObject({
    phase: 'ready',
    error: null,
  });
  await persistence.destroy();
});

it.each([
  ['a checkpoint', 'clean', 1],
  ['a single update', 'single-update', 1],
  ['a checkpoint and what followed it', 'suffix', 2],
  ['a later edit', 'edit', 2],
  ['a later delete', 'delete', 2],
] as const)(
  'hands over the verified opening records once, with %s',
  async (_name, mode, records) => {
    const { journal } = journalOf([]);
    const source = new Y.Doc();
    source.getMap('items').set('n', 'x');
    const first = Y.encodeStateAsUpdate(source);
    const before = Y.encodeStateVector(source);
    source.getMap('items').set('later', 'y');
    const second = Y.encodeStateAsUpdate(source, before);
    journal.load = async () => ({
      ...load(
        mode === 'suffix' ? [second] : mode === 'single-update' ? [first] : [],
        mode === 'single-update' ? null : first,
      ),
      verified: true as const,
    });
    const target = new Y.Doc();
    const store = new JournalPersistence(journal, 'doc', target, 1024);
    await store.whenSynced();
    if (mode === 'edit') target.getMap('items').set('m', 'z');
    if (mode === 'delete') target.getMap('items').delete('n');
    const taken = store.takeOpeningRecords();
    expect(taken).toHaveLength(records);
    // The journal's own bytes, never a new encoding of them.
    expect(taken![0]).toBe(first);
    const replica = new Y.Doc();
    for (const record of taken!) Y.applyUpdate(replica, record);
    expect(replica.getMap('items').toJSON()).toEqual(
      target.getMap('items').toJSON(),
    );
    expect(Y.encodeStateVector(replica)).toEqual(Y.encodeStateVector(target));
    expect(store.takeOpeningRecords()).toBeNull();
    await store.destroy();
    for (const doc of [source, target, replica]) doc.destroy();
  },
);

it.each([
  'pending',
  'unverified',
  'expired',
  'limit',
  'edits-past-the-limit',
  'disabled',
] as const)(
  'keeps no opening records it cannot vouch for (%s)',
  async (mode) => {
    const { journal } = journalOf([]);
    const source = new Y.Doc();
    source.getMap('items').set('n', 'x');
    const bytes = Y.encodeStateAsUpdate(source);
    journal.load = async () => ({
      ...load([], bytes),
      verified: mode === 'unverified' ? undefined : (true as const),
    });
    const target = new Y.Doc();
    const store = new JournalPersistence(
      journal,
      'doc',
      target,
      mode === 'disabled'
        ? undefined
        : mode === 'limit'
          ? bytes.length - 1
          : bytes.length + 64,
    );
    await store.whenSynced();
    if (mode === 'edits-past-the-limit')
      target.getMap('items').set('m', 'z'.repeat(64));
    if (mode === 'pending') {
      const other = new Y.Doc();
      other.getMap('items').set('x', 1);
      const sv = Y.encodeStateVector(other);
      other.getMap('items').set('y', 2);
      Y.applyUpdate(target, Y.encodeStateAsUpdate(other, sv));
      expect(target.store.pendingStructs).not.toBeNull();
      other.destroy();
    }
    if (mode === 'expired') await store.destroy();
    expect(store.takeOpeningRecords()).toBeNull();
    await store.destroy();
    source.destroy();
    target.destroy();
  },
);

it('reuses a verified combined checkpoint only if compaction already took it', async () => {
  const { updates } = history();
  const { journal } = journalOf(updates);
  journal.load = async () => ({ ...load(updates), verified: true as const });
  let encoded: Uint8Array | null = null;
  journal.offerCheckpoint = (offer) => {
    encoded = offer.encode();
  };
  const doc = new Y.Doc();
  const persistence = new JournalPersistence(journal, 'doc', doc, 1024 * 1024);
  await persistence.whenSynced();
  expect(encoded).not.toBeNull();
  expect(persistence.takeOpeningRecords()).toEqual([encoded]);
  await persistence.destroy();
  doc.destroy();
});
