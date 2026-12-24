import { expect, it, vi } from 'vitest';
import {
  createJournalCompactor,
  type CompactableJournal,
} from '../../src/host/local-library/journalCompactor';
/** Accounts for persisted records the way the native store does. */
function fixture(
  budget = { maxUpdates: 2, maxBytes: 1024 },
  maxBytesBesideDocument?: number,
) {
  const disk = new Map<string, { checkpoint: number; updates: number[] }>();
  const stored = (streamId: string) => {
    const stream = disk.get(streamId) ?? { checkpoint: 0, updates: [] };
    disk.set(streamId, stream);
    return stream;
  };
  const journal = {
    size: vi.fn<CompactableJournal['size']>(async (streamId) => {
      const { checkpoint, updates } = stored(streamId);
      return {
        checkpointBytes: checkpoint,
        updateCount: updates.length,
        updateBytes: updates.reduce((sum, bytes) => sum + bytes, 0),
        largestUpdateBytes: Math.max(0, ...updates),
      };
    }),
    load: vi.fn<CompactableJournal['load']>(async (streamId) => ({
      checkpoint: null,
      updates: [new Uint8Array([1])],
      sequence: String(stored(streamId).updates.length),
    })),
    checkpoint: vi.fn<CompactableJournal['checkpoint']>(
      async (streamId, sequence, snapshot) => {
        const stream = stored(streamId);
        stream.checkpoint = snapshot.byteLength;
        stream.updates.splice(0, Number(sequence));
      },
    ),
  };
  const compact = vi.fn<Parameters<typeof createJournalCompactor>[1]>(
    async () => new Uint8Array([9]),
  );
  const registry = createJournalCompactor(
    journal,
    compact,
    budget,
    maxBytesBesideDocument,
  );
  return {
    journal,
    compact,
    /** Records already on disk before this session. */
    persist: (streamId: string, ...updates: number[]) =>
      stored(streamId).updates.push(...updates),
    compactor: {
      ...registry,
      appended(input: ReturnType<typeof append>) {
        stored(input.streamId).updates.push(input.update.byteLength);
        registry.appended(input);
      },
    },
  };
}
const append = (operationId: string, streamId = 'doc', bytes = 1) => ({
  streamId,
  operationId,
  update: new Uint8Array(bytes),
});
it('compacts the acknowledged persisted prefix only at the budget', async () => {
  const { journal, compact, compactor } = fixture();
  compactor.appended(append('one'));
  expect(journal.load).not.toHaveBeenCalled();
  compactor.appended(append('two'));
  await compactor.drain();
  expect(compact).toHaveBeenCalledWith(
    {
      checkpoint: null,
      updates: [new Uint8Array([1])],
      sequence: '2',
    },
    expect.any(AbortSignal),
  );
  expect(journal.checkpoint).toHaveBeenCalledWith(
    'doc',
    '2',
    new Uint8Array([9]),
    expect.any(AbortSignal),
  );
  await compactor.close();
});
it('retains new work arriving during a checkpoint and schedules its next prefix', async () => {
  const { journal, compact, compactor } = fixture();
  let release!: (value: Uint8Array) => void;
  compact.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  await vi.waitFor(() => expect(compact).toHaveBeenCalledTimes(1));
  const resume = compactor.hold('doc');
  compactor.appended(append('three'));
  compactor.appended(append('four'));
  release(new Uint8Array([9]));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
  resume();
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(2);
  await compactor.close();
});
it('defers a stream through 129 acknowledgements without holding another stream', async () => {
  const { journal, compact, compactor } = fixture({
    maxUpdates: 128,
    maxBytes: 1024,
  });
  const first = compactor.hold('doc');
  const last = compactor.hold('doc');
  for (let index = 0; index < 129; index++)
    compactor.appended(append(String(index)));
  await compactor.drain();
  expect(compact).not.toHaveBeenCalled();

  compactor.appended(append('other-one', 'other-doc', 600));
  compactor.appended(append('other-two', 'other-doc', 600));
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledExactlyOnceWith(
    'other-doc',
    expect.any(AbortSignal),
  );

  first();
  first();
  await compactor.drain();
  expect(compact).toHaveBeenCalledTimes(1);
  last();
  last();
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledTimes(2);
  expect(journal.load).toHaveBeenLastCalledWith('doc', expect.any(AbortSignal));
  expect(journal.checkpoint).toHaveBeenLastCalledWith(
    'doc',
    '129',
    new Uint8Array([9]),
    expect.any(AbortSignal),
  );
  await compactor.close();
});
it('skips a checkpoint held after scheduling and starts another eligible stream', async () => {
  const { journal, compactor } = fixture();
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  const resume = compactor.hold('doc');
  compactor.appended(append('three', 'other-doc'));
  compactor.appended(append('four', 'other-doc'));

  await compactor.drain();
  expect(journal.load).toHaveBeenCalledExactlyOnceWith(
    'other-doc',
    expect.any(AbortSignal),
  );
  resume();
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledTimes(2);
  expect(journal.load).toHaveBeenLastCalledWith('doc', expect.any(AbortSignal));
  await compactor.close();
});
it('does not open a checkpoint still queued when the compactor closes', async () => {
  const { journal, compactor } = fixture();
  compactor.appended(append('one'));
  compactor.appended(append('two'));

  await compactor.close();
  expect(journal.load).not.toHaveBeenCalled();
});
it('closes without waiting on a hold and ignores a late release', async () => {
  const { compact, compactor } = fixture();
  const resume = compactor.hold('doc');
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  await compactor.close();
  resume();
  await compactor.drain();
  expect(compact).not.toHaveBeenCalled();
});
it('a failed checkpoint is retried only after another whole budget of work', async () => {
  const { journal, compact, compactor } = fixture();
  compact.mockRejectedValueOnce(new Error('worker stopped'));
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  await compactor.drain();
  expect(journal.checkpoint).not.toHaveBeenCalled();
  compactor.appended(append('three'));
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledTimes(1);
  compactor.appended(append('four'));
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledTimes(2);
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
  await compactor.close();
  compactor.appended(append('closed'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
});
it('compacts a held stream once it is four budgets over, so holds never grow it without bound', async () => {
  const { journal, compact, compactor } = fixture({
    maxUpdates: 128,
    maxBytes: 1 << 30,
  });
  const held = compactor.hold('doc');
  for (let index = 0; index < 511; index++)
    compactor.appended(append(String(index)));
  await compactor.drain();
  expect(compact).not.toHaveBeenCalled();
  compactor.appended(append('512'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledExactlyOnceWith(
    'doc',
    '512',
    new Uint8Array([9]),
    expect.any(AbortSignal),
  );
  // What it compacted no longer counts; the hold defers the next budget again.
  for (let index = 0; index < 128; index++)
    compactor.appended(append(`next-${index}`));
  await compactor.drain();
  expect(compact).toHaveBeenCalledTimes(1);
  held();
  await compactor.drain();
  expect(compact).toHaveBeenCalledTimes(2);
  await compactor.close();
});
it('never rebuilds an import on its own, right after it lands or when its file is reopened', async () => {
  const landed = fixture({ maxUpdates: 4, maxBytes: 1024 });
  landed.compactor.appended(append('seed'));
  landed.compactor.appended(append('import', 'doc', 20 * 1024));
  await landed.compactor.drain();
  expect(landed.journal.load).not.toHaveBeenCalled();

  const reopened = fixture({ maxUpdates: 4, maxBytes: 1024 });
  reopened.persist('doc', 1, 20 * 1024);
  for (let index = 0; index < 40; index++) {
    reopened.compactor.appended(append(String(index)));
    await reopened.compactor.drain();
  }
  expect(reopened.journal.load).not.toHaveBeenCalled();
  // The metadata is read once to learn the base, not once per edit.
  expect(reopened.journal.size).toHaveBeenCalledTimes(1);
});
it('bounds what accumulates over a large base in proportion to that base', async () => {
  const { journal, persist, compactor } = fixture({
    maxUpdates: 4,
    maxBytes: 1024,
  });
  persist('doc', 10 * 1024);
  for (let index = 0; index < 39; index++)
    compactor.appended(append(String(index)));
  await compactor.drain();
  expect(journal.checkpoint).not.toHaveBeenCalled();
  compactor.appended(append('40'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);

  persist('grown', 10 * 1024);
  for (let index = 0; index < 11; index++)
    compactor.appended(append(`grown-${index}`, 'grown', 1000));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(2);
});
it('folds a tail left by earlier sessions on the first edit after reopening', async () => {
  const { journal, persist, compactor } = fixture({
    maxUpdates: 128,
    maxBytes: 1024,
  });
  persist('doc', ...Array<number>(127).fill(1));
  compactor.appended(append('first'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
});
it('unreadable metadata postpones a checkpoint by a budget instead of looping', async () => {
  const { journal, compactor } = fixture();
  journal.size.mockRejectedValue(new Error('unavailable'));
  compactor.appended(append('one'));
  await compactor.drain();
  expect(journal.size).toHaveBeenCalledTimes(1);
  compactor.appended(append('two'));
  await compactor.drain();
  expect(journal.size).toHaveBeenCalledTimes(1);
  compactor.appended(append('three'));
  await compactor.drain();
  expect(journal.size).toHaveBeenCalledTimes(2);
  expect(journal.load).not.toHaveBeenCalled();
});
it('rebuilds a large journal only while no document is open, and gives way to one', async () => {
  const { journal, compact, compactor } = fixture(undefined, 1024);
  const editorClosed = compactor.documentOpened();
  compactor.appended(append('one', 'doc', 600));
  compactor.appended(append('two', 'doc', 600));
  await compactor.drain();
  expect(journal.load).not.toHaveBeenCalled();

  let signal!: AbortSignal;
  compact.mockImplementationOnce(
    (_prefix, given) =>
      new Promise((_resolve, reject) => {
        signal = given;
        given.addEventListener('abort', () => reject(given.reason));
      }),
  );
  editorClosed();
  editorClosed();
  await vi.waitFor(() => expect(compact).toHaveBeenCalledTimes(1));
  const nextClosed = compactor.documentOpened();
  expect(signal.aborted).toBe(true);
  await compactor.drain();
  expect(journal.checkpoint).not.toHaveBeenCalled();

  nextClosed();
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
});
it('keeps compacting a small journal beside its open document', async () => {
  const { journal, compactor } = fixture();
  compactor.documentOpened();
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
});
it('closing abandons a rebuild in progress and publishes nothing', async () => {
  const { journal, compact, compactor } = fixture();
  compact.mockImplementationOnce(
    (_prefix, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      ),
  );
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  await vi.waitFor(() => expect(compact).toHaveBeenCalledTimes(1));
  await compactor.close();
  expect(journal.checkpoint).not.toHaveBeenCalled();
});

/** What a document reports right after replaying `updates` over `checkpoint`. */
const replayedDocument = (
  updates: number[],
  { checkpoint = 0, snapshot = new Uint8Array(700), streamId = 'doc' } = {},
) => ({
  streamId,
  throughSequence: String(updates.length),
  size: {
    checkpointBytes: checkpoint,
    updateCount: updates.length,
    updateBytes: updates.reduce((sum, bytes) => sum + bytes, 0),
    largestUpdateBytes: Math.max(0, ...updates),
  },
  encode: vi.fn((): Uint8Array | null => snapshot),
});
it('folds a large backlog from its own replayed document while it stays open', async () => {
  const { journal, compact, compactor, persist } = fixture(undefined, 1024);
  persist('doc', 600, 600, 600);
  compactor.documentOpened();
  const offer = replayedDocument([600, 600, 600]);
  compactor.offered(offer);
  // The document is editable as soon as the offer returns.
  expect(offer.encode).toHaveBeenCalledTimes(1);
  compactor.appended(append('edit'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
  expect(journal.checkpoint.mock.calls[0]!.slice(0, 2)).toEqual(['doc', '3']);
  expect(await journal.size('doc')).toMatchObject({
    checkpointBytes: 700,
    updateCount: 1,
  });
  expect(compact).not.toHaveBeenCalled();
  expect(journal.load).not.toHaveBeenCalled();
});
it.each([
  ['a small journal', [300, 300, 300], 0],
  ['an import on its own', [150_000], 0],
  ['a few edits over an import', [150_000, 600, 600], 0],
  ['a tail smaller than its checkpoint', [600, 600, 600], 150_000],
])('does not even encode %s', async (_name, updates, checkpoint) => {
  const { journal, compactor } = fixture(undefined, 1024);
  const offer = replayedDocument(updates, { checkpoint });
  compactor.offered(offer);
  await compactor.drain();
  expect(offer.encode).not.toHaveBeenCalled();
  expect(journal.checkpoint).not.toHaveBeenCalled();
});
it('stores nothing for a document that is not exactly its journal', async () => {
  const { journal, compactor } = fixture(undefined, 1024);
  const offer = replayedDocument([600, 600, 600]);
  offer.encode.mockReturnValue(null);
  compactor.offered(offer);
  await compactor.drain();
  expect(journal.checkpoint).not.toHaveBeenCalled();
});
it('a failed checkpoint of a replayed document is not retried on every edit', async () => {
  const { journal, compactor, persist } = fixture(undefined, 1024);
  persist('doc', 600, 600, 600);
  compactor.documentOpened();
  journal.checkpoint.mockRejectedValueOnce(new Error('disk full'));
  compactor.offered(replayedDocument([600, 600, 600]));
  await compactor.drain();
  compactor.appended(append('edit'));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
  expect(await journal.size('doc')).toMatchObject({ updateCount: 4 });
});
it('waits for the work in progress, and closing interrupts its write', async () => {
  const { journal, compactor } = fixture(undefined, 1024);
  let measured!: () => void;
  journal.size.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        measured = () =>
          resolve({
            checkpointBytes: 0,
            updateCount: 1,
            updateBytes: 1,
            largestUpdateBytes: 1,
          });
      }),
  );
  compactor.appended(append('visit', 'catalog'));
  await vi.waitFor(() => expect(journal.size).toHaveBeenCalledTimes(1));
  compactor.offered(replayedDocument([600, 600, 600]));
  expect(journal.checkpoint).not.toHaveBeenCalled();

  journal.checkpoint.mockImplementationOnce(
    (_stream, _sequence, _snapshot, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      ),
  );
  measured();
  await vi.waitFor(() => expect(journal.checkpoint).toHaveBeenCalledTimes(1));
  await compactor.close();
  compactor.offered(replayedDocument([600, 600, 600]));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(1);
});
