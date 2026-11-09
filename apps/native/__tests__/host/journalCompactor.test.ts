import { expect, it, vi } from 'vitest';
import type { WorkspaceJournal } from '@repo/workspace/persistence';
import { createJournalCompactor } from '../../src/host/local-library/journalCompactor';
function fixture() {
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
    compactor: createJournalCompactor(journal, compact, {
      maxUpdates: 2,
      maxBytes: 1024,
    }),
  };
}
const append = (operationId: string) => ({
  streamId: 'doc',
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
  compactor.appended(append('three'));
  compactor.appended(append('four'));
  release(new Uint8Array([9]));
  await compactor.drain();
  expect(journal.checkpoint).toHaveBeenCalledTimes(2);
  await compactor.close();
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
