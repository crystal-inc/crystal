import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLocalWorkspaceCatalog,
  type WorkspaceId,
} from '../../src';
import { defineWorkspacePreviewRepositoryContract } from './WorkspacePreviewRepository.contract';

const workspaceId = (value: string) => value as WorkspaceId;

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

defineWorkspacePreviewRepositoryContract((scope) => {
  const dbName = `designer-workspace-preview:test:${scope}`;
  return {
    open: () =>
      createLocalWorkspaceCatalog({
        dbName,
        generateId: vi.fn<() => string>(() => crypto.randomUUID()),
      }),
    cleanup: () => deleteDatabase(dbName),
  };
});

describe('LocalWorkspacePreviewRepository', () => {
  it('returns defensive asset copies after a fresh catalog instance opens', async () => {
    const dbName = 'designer-workspace-preview:test:asset-copies';
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('user')
      .mockReturnValueOnce('team')
      .mockReturnValueOnce('lease');
    const first = await createLocalWorkspaceCatalog({ dbName, generateId });
    try {
      const identity = await first.getLocalIdentity();
      const team = await first.getCurrentTeam();
      const id = workspaceId('asset-copy-workspace');
      await first.createWorkspace({
        id,
        name: 'Asset copy',
        location: { kind: 'draft', teamId: team.id, ownerId: identity.userId },
        actorId: identity.userId,
        at: 0,
      });
      await first.previews.markStale({
        workspaceId: id, sourceRevision: 'revision', firstPageId: null,
        rendererVersion: '1', preset: 'workspace-card-v1', width: 960, height: 600, at: 1,
      });
      const lease = await first.previews.beginGeneration({
        workspaceId: id, sourceRevision: 'revision', firstPageId: null, at: 2, leaseMs: 10,
      });
      if (!lease) throw new Error('Expected a lease');
      const input = new Uint8Array([1, 2, 3]);
      const manifest = await first.previews.commitGeneration({
        lease, asset: { bytes: input, mimeType: 'image/png' }, at: 3,
      });
      if (!manifest?.reference) throw new Error('Expected a preview reference');
      input[0] = 9;
      const firstRead = await first.previews.readAsset(manifest.reference);
      if (!firstRead) throw new Error('Expected preview asset');
      firstRead.bytes[1] = 9;
      await first.destroy();

      const reopened = await createLocalWorkspaceCatalog({ dbName, generateId });
      try {
        await expect(reopened.previews.readAsset(manifest.reference)).resolves.toEqual({
          bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png',
        });
      } finally {
        await reopened.destroy();
      }
    } finally {
      await first.destroy();
      await deleteDatabase(dbName);
    }
  });
});
