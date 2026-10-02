import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import { unpack } from '@repo/crystal-format';
import { save as hostSave } from '../../_setup/clientHost';
import { CrystalExportError, exportCrystalWorkspace } from '@/features/crystal-file/exportCrystal';

const created = new Set<string>();
afterEach(async () => {
  for (const id of created) await deleteDatabase(workspaceDbName(id));
  created.clear();
  vi.restoreAllMocks();
  hostSave.mockClear();
});

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * The document y-indexeddb has persisted for this workspace, rebuilt from its
 * raw `updates` store. (y-indexeddb stores the doc's state on its first sync,
 * so an attached-but-untouched document leaves one EMPTY update, not none.)
 */
async function persistedDocument(workspaceId: string): Promise<Y.Doc> {
  const ydoc = new Y.Doc();
  const name = workspaceDbName(workspaceId);
  if (!(await indexedDB.databases()).some((database) => database.name === name)) return ydoc;
  const updates = await new Promise<Uint8Array[]>((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('updates')) {
        db.close();
        resolve([]);
        return;
      }
      const all = db.transaction('updates').objectStore('updates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        db.close();
        resolve(all.result as Uint8Array[]);
      };
    };
  });
  for (const update of updates) Y.applyUpdate(ydoc, update);
  return ydoc;
}

describe('exportCrystalWorkspace', () => {
  it('refuses a workspace this device never opened, persisting nothing and releasing the document', async () => {
    const workspaceId = `never-opened-${crypto.randomUUID()}`;
    created.add(workspaceId);
    const open = vi.spyOn(WorkspaceDoc, 'open');

    const exporting = exportCrystalWorkspace(workspaceId, 'Remote');
    await expect(exporting).rejects.toBeInstanceOf(CrystalExportError);
    await expect(exporting).rejects.toMatchObject({ code: 'not-local' });

    expect(hostSave).not.toHaveBeenCalled();
    // No seed reached IndexedDB, so the next editor open still waits for the server.
    const persisted = await persistedDocument(workspaceId);
    expect(persisted.share.size).toBe(0);
    expect(Y.encodeStateVector(persisted)).toEqual(new Uint8Array([0]));
    // The borrowed document was torn down, not left in the pool: a new open builds a new one.
    const borrowed = await open.mock.results[0]!.value;
    open.mockRestore();
    const reopened = await WorkspaceDoc.open({
      workspaceId,
      onFreshDocument: async () => 'await-authority',
    });
    expect(reopened).not.toBe(borrowed);
    expect(reopened.isAwaitingAuthority()).toBe(true);
    await reopened.destroy();
  });

  it('exports a workspace opened on this device before', async () => {
    const workspaceId = `opened-${crypto.randomUUID()}`;
    created.add(workspaceId);
    const seeded = await WorkspaceDoc.open({ workspaceId, workspaceName: 'Local' });
    const pageNames = seeded.getPages().map((page) => page.name);
    await seeded.destroy();
    let saved: Uint8Array | null = null;
    hostSave.mockImplementationOnce(async (data) => {
      saved = data as Uint8Array;
      return 'saved';
    });

    expect(await exportCrystalWorkspace(workspaceId, 'Local')).toBe('saved');

    expect(hostSave).toHaveBeenCalledWith(expect.any(Uint8Array), 'Local.crystal', 'application/zip');
    const unpacked = unpack(saved!);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    for (const name of pageNames) expect(unpacked.bundle.text).toContain(`name="${name}"`);
  });
});
