import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  WorkspaceDoc,
  createLocalWorkspaceCatalog,
  type WorkspaceRef,
} from '@repo/workspace';
import { createLocalDocumentRecovery } from '@/features/local-library/localDocumentRecovery';
import { createPendingLocalRecovery } from '@/features/local-library/pendingLocalRecovery';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { importLocalRecovery } from '@/features/local-library/importLocalRecovery';
it('restores a complete emergency document as an idempotent separate native file without an extra seeded page', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({ workspaceId: 'same-id' });
  source.renamePage(source.getPages()[0]!.id, 'Retained unsaved edit');
  const ref: WorkspaceRef = { workspaceId: source.id, origin: lib.ref.origin };
  const bytes = await createLocalDocumentRecovery(source, ref);
  try {
    const first = await importLocalRecovery({ bytes, target, catalog });
    const second = await importLocalRecovery({ bytes, target, catalog });
    expect(second).toEqual(first);
    expect(first[0]!.workspaceId).not.toBe(source.id);
    const reopened = await WorkspaceDoc.open({
      workspaceId: first[0]!.workspaceId,
      storage: target.storage.forDocument(first[0]!.workspaceId),
    });
    try {
      expect(reopened.getPages().map((page) => page.name)).toEqual([
        'Retained unsaved edit',
      ]);
    } finally {
      await reopened.destroy();
    }
  } finally {
    await source.destroy();
    await catalog.destroy();
    await target.close();
  }
});
it('rejects a foreign account and a pending archive for another library before any native append', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const update = Y.encodeStateAsUpdate(new Y.Doc());
  try {
    for (const scope of [
      { accountId: 'someone-else', libraryId: target.libraryId },
      { accountId: target.accountId, libraryId: crypto.randomUUID() },
    ]) {
      const bytes = await createPendingLocalRecovery([
        { kind: 'document', ...scope, workspaceId: 'same-id', update },
      ]);
      const before = vi.mocked(lib.journal.append).mock.calls.length;
      await expect(
        importLocalRecovery({ bytes, target, catalog }),
      ).rejects.toThrow(/same account and library/);
      expect(vi.mocked(lib.journal.append).mock.calls.length).toBe(before);
    }
  } finally {
    await catalog.destroy();
    await target.close();
  }
});
it('rejects malformed catalog recovery before changing the live catalog', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const { getLocalWorkspaceCatalogBinding } = await import('@repo/workspace');
  const binding = getLocalWorkspaceCatalogBinding(catalog)!;
  const before = await binding.captureRecovery();
  const bad = new Y.Doc();
  bad.getMap('workspaces').set('malformed', 'not a catalog record');
  try {
    await expect(
      binding.restoreRecovery(Y.encodeStateAsUpdate(bad), before.bootstrap),
    ).rejects.toThrow();
    expect((await binding.captureRecovery()).update).toEqual(before.update);
  } finally {
    bad.destroy();
    await catalog.destroy();
    await target.close();
  }
});
