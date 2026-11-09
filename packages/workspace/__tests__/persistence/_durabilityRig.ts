import * as Y from 'yjs';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { JournalPersistence } from '../../src/persistence/JournalPersistence';
import {
  WorkspaceWriteError,
  type WorkspaceJournal,
  type WorkspaceWriteReceipt,
} from '../../src/persistence/types';

export function createDurabilityRig() {
  const workspaceId = crypto.randomUUID();
  const libraryId = crypto.randomUUID();
  const updates: Uint8Array[] = [];
  const prefixHasMissingStructs: boolean[] = [];
  const receipts = new Map<string, WorkspaceWriteReceipt>();
  let failure: 'not-committed' | 'unknown' | null = null;
  let doc: WorkspaceDoc | undefined;
  let provider: JournalPersistence;
  let gate: Promise<void> | undefined;
  let release: (() => void) | undefined;
  const journal: WorkspaceJournal = {
    async load() {
      return {
        checkpoint: null,
        updates: updates.map((bytes) => bytes.slice()),
        sequence: String(updates.length),
      };
    },
    async append(input) {
      await gate;
      const replay = receipts.get(input.operationId);
      if (replay) return replay;
      const outcome = failure;
      failure = null;
      if (outcome === 'not-committed')
        throw new WorkspaceWriteError(outcome, 'disk full');
      updates.push(input.update.slice());
      const restored = new Y.Doc();
      for (const bytes of updates) Y.applyUpdate(restored, bytes);
      prefixHasMissingStructs.push(restored.store.pendingStructs !== null);
      restored.destroy();
      const receipt = {
        libraryId,
        workspaceId,
        operationId: input.operationId,
        sequence: String(updates.length),
      };
      receipts.set(input.operationId, receipt);
      if (outcome === 'unknown')
        throw new WorkspaceWriteError(outcome, 'lost reply');
      return receipt;
    },
    async publishMigration(input) {
      const prior = receipts.get(input.operationId);
      if (prior) return prior;
      if (input.expectedSequence !== String(updates.length))
        throw new Error('MIGRATION_CONFLICT');
      return journal.append(input);
    },
    async checkpoint() {
      throw new Error('Compaction is not part of this rig');
    },
    async resolveReceipt(id) {
      return receipts.get(id) ?? null;
    },
    async flush() {},
  };
  const open = async () => {
    doc = await WorkspaceDoc.open({
      workspaceId,
      storage: {
        poolKey: libraryId,
        create: (_name, ydoc) => {
          provider = new JournalPersistence(journal, workspaceId, ydoc);
          return provider;
        },
      },
    });
    await doc.flushPersistence();
    return doc;
  };
  return {
    journal,
    updates,
    receipts,
    prefixHasMissingStructs,
    open,
    get provider() {
      return provider;
    },
    async reopen() {
      await doc?.destroy();
      doc = undefined;
      return open();
    },
    async destroy() {
      release?.();
      await doc?.destroy();
    },
    failNextWrite(outcome: 'not-committed' | 'unknown') {
      failure = outcome;
    },
    holdWrites() {
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    releaseWrites() {
      release?.();
      gate = undefined;
    },
  };
}
