import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import { fromWorkspace, print, unpack } from '@repo/crystal-format';
import { save as hostSave } from '../../_setup/clientHost';
import { createFakeWorkspaceCatalog, fakeProjectId, fakeTeamId } from '../workspace-catalog/_fakeCatalog';
import { exportCrystalDocument } from '@/features/crystal-file/exportCrystal';
import { importCrystalFile } from '@/features/crystal-file/importCrystalFile';
import { fileOf, seededWorkspace } from './_crystalFixtures';

const created = new Set<string>();
afterEach(async () => {
  for (const id of created) await deleteDatabase(workspaceDbName(id));
  created.clear();
  vi.clearAllMocks();
});

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

describe('crystal export → import → export', () => {
  it('exports a zip whose design.crystal re-imports to a byte-identical print, with the image restored', async () => {
    const { doc, imageBytes } = await seededWorkspace();
    let saved: Uint8Array | null = null;
    hostSave.mockImplementationOnce(async (data) => {
      saved = data as Uint8Array;
      return 'saved';
    });
    expect(await exportCrystalDocument(doc, 'Seed')).toBe('saved');
    expect(hostSave).toHaveBeenCalledWith(expect.any(Uint8Array), 'Seed.crystal', 'application/zip');
    const unpacked = unpack(saved!);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    expect(unpacked.bundle.text).toBe(print(fromWorkspace(doc)));

    const fake = createFakeWorkspaceCatalog();
    const result = await importCrystalFile(fileOf(saved!, 'Seed.crystal'), {
      catalog: fake.catalog,
      location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
      generateId: () => 'crystal-ws',
    });
    created.add(result.workspaceId);
    expect(result.warnings).toEqual([]);
    const imported = await WorkspaceDoc.open({ workspaceId: result.workspaceId });
    expect(print(fromWorkspace(imported))).toBe(unpacked.bundle.text);
    expect(imported.getImage('sha256:img')).toEqual(imageBytes);
    expect(imported.getPages().map((page) => page.name)).toEqual(['Page 1', 'Library']);
    await imported.destroy();
    result.dispose();
    await doc.destroy();
  });
});
