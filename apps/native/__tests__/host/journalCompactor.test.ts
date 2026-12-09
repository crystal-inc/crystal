import { expect, it, vi } from 'vitest';
import type { WorkspaceJournal } from '@repo/workspace/persistence';
import { createJournalCompactor } from '../../src/host/local-library/journalCompactor';
function fixture(budget = { maxUpdates: 2, maxBytes: 1024 }) {
  const journal: WorkspaceJournal = {
    append: vi.fn(async (input) => ({
      libraryId: 'lib',
      workspaceId: input.streamId,
      operationId: input.operationId,
      sequence: '2',
    })),
    publishMigration: vi.fn(async (input) => ({
      libraryId: 'lib',
      workspaceId: input.streamId,
      operationId: input.operationId,
      sequence: '2',
    })),
    load: vi.fn(async () => ({
      checkpoint: null,
      updates: [new Uint8Array([1])],
      sequence: '2',
    })),
    checkpoint: vi.fn(async () => {}),
    resolveReceipt: vi.fn(async () => null),
    flush: vi.fn(async () => {}),
  };
  const compact = vi.fn(async () => new Uint8Array([9]));
  return {
    journal,
    compact,
    compactor: createJournalCompactor(journal, compact, budget),
  };
}
const append = (operationId: string, streamId = 'doc') => ({
  streamId,
  operationId,
  update: new Uint8Array([1]),
});
it('compacts the acknowledged persisted prefix only at the budget', async () => {
  const { journal, compact, compactor } = fixture();
  compactor.appended(append('one'));
  expect(journal.load).not.toHaveBeenCalled();
  compactor.appended(append('two'));
  await compactor.drain();
  expect(compact).toHaveBeenCalledWith({
    checkpoint: null,
    updates: [new Uint8Array([1])],
    sequence: '2',
  });
  expect(journal.checkpoint).toHaveBeenCalledWith(
    'doc',
    '2',
    new Uint8Array([9]),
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
  for (let index = 0; index < 129; index++) {
    const input = append(String(index));
    await journal.append(input);
    compactor.appended(input);
  }
  await compactor.drain();
  expect(journal.append).toHaveBeenCalledTimes(129);
  expect(compact).not.toHaveBeenCalled();

  compactor.appended({
    ...append('other', 'other-doc'),
    update: new Uint8Array(1024),
  });
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledExactlyOnceWith('other-doc');

  first();
  first();
  await compactor.drain();
  expect(compact).toHaveBeenCalledTimes(1);
  last();
  last();
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledTimes(2);
  expect(journal.load).toHaveBeenLastCalledWith('doc');
  expect(journal.checkpoint).toHaveBeenLastCalledWith(
    'doc',
    '2',
    new Uint8Array([9]),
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
  expect(journal.load).toHaveBeenCalledExactlyOnceWith('other-doc');
  resume();
  await compactor.drain();
  expect(journal.load).toHaveBeenCalledTimes(2);
  expect(journal.load).toHaveBeenLastCalledWith('doc');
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
it('a failed optional checkpoint never fails an acknowledged edit or loops', async () => {
  const { journal, compact, compactor } = fixture();
  compact.mockRejectedValueOnce(new Error('worker stopped'));
  compactor.appended(append('one'));
  compactor.appended(append('two'));
  await compactor.drain();
  expect(journal.checkpoint).not.toHaveBeenCalled();
  compactor.appended(append('three'));
  await compactor.drain();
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
    '2',
    new Uint8Array([9]),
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
