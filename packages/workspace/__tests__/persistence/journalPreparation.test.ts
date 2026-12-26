import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { JournalPersistence } from '../../src/persistence/JournalPersistence';
import type { WorkspaceJournal } from '../../src/persistence/types';
function fixture() {
  const writes: Uint8Array[] = [];
  const journal: WorkspaceJournal = {
    load: async () => ({ checkpoint: null, updates: [], sequence: '0' }),
    append: vi.fn(async (input) => {
      writes.push(input.update);
      return {
        libraryId: 'library',
        workspaceId: input.streamId,
        operationId: input.operationId,
        sequence: String(writes.length),
      };
    }),
    publishMigration: async () => {
      throw new Error('Not used by this rig');
    },
    resolveReceipt: async () => null,
    checkpoint: async () => {},
    flush: async () => {},
  };
  const doc = new Y.Doc();
  const provider = new JournalPersistence(journal, 'document', doc);
  return { doc, provider, journal, writes };
}
it('does not acknowledge text until required resource preparation and all prefix clocks are captured', async () => {
  const { doc, provider, journal, writes } = fixture();
  await provider.whenSynced();
  let dirty = true;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider.setCommitPreparation({
    pending: () => dirty,
    prepare: async () => {
      await waiting;
      doc.getMap('fonts').set('font', new Uint8Array([0, 255]));
      dirty = false;
    },
  });
  doc.getText('text').insert(0, 'a');
  await Promise.resolve();
  await Promise.resolve();
  doc.getText('text').insert(1, 'b');
  expect(journal.append).not.toHaveBeenCalled();
  expect(provider.getSnapshot().pendingBytes).toBeGreaterThan(0);
  release();
  await provider.flush();
  expect(writes).toHaveLength(1);
  const reopened = new Y.Doc();
  Y.applyUpdate(reopened, writes[0]!);
  expect(reopened.store.pendingStructs).toBeNull();
  expect(reopened.getText('text').toString()).toBe('ab');
  expect(reopened.getMap('fonts').get('font')).toEqual(
    new Uint8Array([0, 255]),
  );
  await provider.destroy();
  doc.destroy();
  reopened.destroy();
});
it('keeps direct input after a resource preparation failure and retries before writing', async () => {
  const { doc, provider, journal } = fixture();
  await provider.whenSynced();
  let dirty = true;
  const prepare = vi.fn(async () => {
    if (prepare.mock.calls.length === 1) throw Error('Missing required font');
    dirty = false;
  });
  provider.setCommitPreparation({ pending: () => dirty, prepare });
  doc.getText('text').insert(0, 'retained');
  await expect(provider.flush()).rejects.toThrow('Missing required font');
  expect(provider.getSnapshot().phase).toBe('blocked');
  expect(journal.append).not.toHaveBeenCalled();
  expect(doc.getText('text').toString()).toBe('retained');
  await provider.flush();
  expect(provider.getSnapshot().phase).toBe('ready');
  expect(journal.append).toHaveBeenCalledOnce();
  await provider.destroy();
  doc.destroy();
});
it('counts synchronous direct and atomic captures and refuses a single oversized resource before copying', async () => {
  const { doc, provider } = fixture();
  await provider.whenSynced();
  doc.getMap('direct').set('key', 'value');
  expect(provider.getSnapshot().pendingBytes).toBeGreaterThan(0);
  expect(() => provider.assertCanCaptureBytes(64 * 1024 * 1024 + 1)).toThrow();
  await provider.flush();
  provider.beginAtomic('atomic');
  doc.getMap('atomic').set('key', 'value');
  expect(provider.getSnapshot().pendingBytes).toBeGreaterThan(0);
  await provider.finishAtomic('atomic', 'commit');
  await provider.destroy();
  doc.destroy();
});
it('can retire an unexposed provider whose hydration failed, without flushing or writing an empty replacement', async () => {
  const { journal } = fixture();
  vi.spyOn(journal, 'load').mockRejectedValueOnce(Error('Read unavailable'));
  const doc = new Y.Doc();
  const provider = new JournalPersistence(journal, 'failed', doc);
  await expect(provider.whenSynced()).rejects.toThrow('Read unavailable');
  await expect(provider.destroy()).resolves.toBeUndefined();
  expect(journal.append).not.toHaveBeenCalled();
  doc.destroy();
});

it.each(['commit', 'rollback'] as const)(
  'restores the edit limit after import %s',
  async (outcome) => {
    const { provider, doc } = fixture();
    await provider.whenSynced();
    const mib = 1024 * 1024;
    expect(() => provider.beginImportResources()).toThrow();
    provider.beginAtomic('import');
    expect(() => provider.assertCanCaptureBytes(65 * mib)).toThrow();
    provider.beginImportResources();
    expect(() => provider.assertCanCaptureBytes(256 * mib)).not.toThrow();
    expect(() => provider.assertCanCaptureBytes(256 * mib + 1)).toThrow();
    await provider.finishAtomic('import', outcome);
    expect(() => provider.assertCanCaptureBytes(65 * mib)).toThrow();
    await provider.destroy();
    doc.destroy();
  },
);
