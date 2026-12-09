import { vi } from 'vitest';
import type { LocalLibraryHost } from '@/platform';
import {
  createJournalWorkspaceStorage,
  createVersionedKeyedValueStore,
  type WorkspaceJournal,
} from '@repo/workspace/persistence';
export function localLibraryFixture(
  libraryId: string = crypto.randomUUID(),
  seedDocument = true,
) {
  const updates = new Map<string, Uint8Array[]>([
    ...(seedDocument ? [['same-id', []] as [string, Uint8Array[]]] : []),
    ['catalog', []],
  ]);
  const receipts = new Map<
    string,
    {
      libraryId: string;
      workspaceId: string | null;
      operationId: string;
      sequence: string;
    }
  >();
  let sequence = 0;
  const journal: WorkspaceJournal = {
    load: vi.fn(async (stream) => {
      const found = updates.get(stream);
      if (!found) throw new Error('STREAM_NOT_FOUND');
      return {
        checkpoint: null,
        updates: found.map((bytes) => bytes.slice()),
        sequence: String(sequence),
      };
    }),
    append: vi.fn(async (input) => {
      const prior = receipts.get(input.operationId);
      if (prior) return prior;
      const found = updates.get(input.streamId);
      if (!found) throw new Error('STREAM_NOT_FOUND');
      found.push(input.update.slice());
      const receipt = {
        libraryId,
        workspaceId: input.streamId === 'catalog' ? null : input.streamId,
        operationId: input.operationId,
        sequence: String(++sequence),
      };
      receipts.set(input.operationId, receipt);
      return receipt;
    }),
    publishMigration: async (input) => {
      const prior = receipts.get(input.operationId);
      if (prior) return prior;
      if (input.expectedSequence !== String(sequence))
        throw new Error('MIGRATION_CONFLICT');
      return journal.append(input);
    },
    checkpoint: async () => {
      throw new Error('Not used');
    },
    resolveReceipt: async (operationId) => receipts.get(operationId) ?? null,
    flush: vi.fn(async () => {}),
  };
  const entries = new Map<string, { version: string; value: Uint8Array }>();
  const values = createVersionedKeyedValueStore({
    getMany: async (keys) =>
      keys.map(
        (key) => entries.get(key) ?? { version: null, value: undefined },
      ),
    compareExchange: async (key, version, value) => {
      const current = entries.get(key);
      if ((current?.version ?? null) !== version)
        return { applied: false, version: current?.version ?? null };
      const next = String(++sequence);
      if (value === undefined) entries.delete(key);
      else entries.set(key, { version: next, value: value.slice() });
      return { applied: true, version: value === undefined ? null : next };
    },
  });
  const reservations = new Map<
    string,
    {
      attemptId: string;
      token: string;
      state: 'reserved' | 'populated' | 'published';
    }
  >();
  function own(input: { workspaceId: string; token: string }) {
    const current = reservations.get(input.workspaceId);
    if (!current || current.token !== input.token)
      throw new Error('Foreign reservation');
    return current;
  }
  const storage = createJournalWorkspaceStorage({
    libraryId,
    journal,
    async reserve(workspaceId, attemptId) {
      let entry = reservations.get(workspaceId);
      if (entry && entry.attemptId !== attemptId)
        throw new Error('Already reserved');
      if (!entry) {
        if (updates.has(workspaceId)) throw new Error('Already exists');
        entry = { attemptId, token: crypto.randomUUID(), state: 'reserved' };
        reservations.set(workspaceId, entry);
        updates.set(workspaceId, []);
      }
      return { libraryId, workspaceId, attemptId, token: entry.token };
    },
    async inspect(input) {
      return own(input).state;
    },
    async markPopulated(input) {
      const entry = own(input);
      if (entry.state !== 'reserved' && entry.state !== 'populated')
        throw new Error('Invalid transition');
      entry.state = 'populated';
    },
    async markPublished(input) {
      own(input).state = 'published';
    },
    async restartReserved(input) {
      if (own(input).state !== 'reserved') throw new Error('Already populated');
      updates.set(input.workspaceId, []);
    },
    async releaseOwned(input) {
      if (own(input).state !== 'reserved') return;
      updates.delete(input.workspaceId);
      reservations.delete(input.workspaceId);
    },
  });
  const close = vi.fn(async () => {});
  let borrowers = 0;
  const host: LocalLibraryHost = {
    verifyAccount: vi.fn(async () => {}),
    open: vi.fn(async (accountId) => {
      borrowers++;
      let closed = false;
      return {
        libraryId,
        accountId,
        storage,
        journal,
        values,
        async assertCanOpenDocument(id: string) {
          if (seedDocument && id === 'same-id') return;
          if (reservations.get(id)?.state !== 'published')
            throw new Error('STREAM_NOT_FOUND');
        },
        async close() {
          if (closed) return;
          closed = true;
          if (--borrowers === 0) await close();
        },
        reveal: async () => {},
      };
    }),
  };
  return {
    storage,
    values,
    host,
    journal,
    close,
    ref: {
      workspaceId: 'same-id',
      origin: { kind: 'local' as const, libraryId, accountId: 'test-user' },
    },
  };
}
